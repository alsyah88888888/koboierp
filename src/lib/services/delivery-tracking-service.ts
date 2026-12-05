import { revalidatePath } from "next/cache";

export type DeliveryStage =
    | "ISSUED"
    | "PREPARING"
    | "ON_DELIVERY"
    | "ARRIVED"
    | "DELIVERED"
    | "DELAYED";

export const DELIVERY_STAGE_META: Record<
    DeliveryStage,
    { label: string; shortLabel: string; order: number; nextStage?: DeliveryStage }
> = {
    ISSUED: {
        label: "Surat Jalan Diterbitkan",
        shortLabel: "SJ Terbit",
        order: 1,
        nextStage: "PREPARING",
    },
    PREPARING: {
        label: "Disiapkan / Muat di Gudang",
        shortLabel: "Disiapkan",
        order: 2,
        nextStage: "ON_DELIVERY",
    },
    ON_DELIVERY: {
        label: "Dalam Perjalanan (On Delivery)",
        shortLabel: "Di Jalan",
        order: 3,
        nextStage: "ARRIVED",
    },
    ARRIVED: {
        label: "Tiba di Tujuan / Bongkar",
        shortLabel: "Tiba / Bongkar",
        order: 4,
        nextStage: "DELIVERED",
    },
    DELIVERED: {
        label: "Diterima Customer (Delivered)",
        shortLabel: "Diterima",
        order: 5,
    },
    DELAYED: {
        label: "Tertunda / Kendala Pengiriman",
        shortLabel: "Kendala",
        order: 3,
        nextStage: "ON_DELIVERY",
    },
};

function formatTrackingTimestamp(dateInput: Date | string) {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return "-";
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${dd}-${mm}-${yyyy} ${hh}:${min}`;
}

export function buildDefaultTrackingTitle(
    status: DeliveryStage,
    location?: string | null,
    actorName?: string | null,
    eventTime?: Date | string | null
) {
    const loc = (location || "").trim().toUpperCase();
    const actor = (actorName || "").trim();
    const ts = eventTime ? formatTrackingTimestamp(eventTime) : formatTrackingTimestamp(new Date());

    switch (status) {
        case "ISSUED":
            return `SURAT JALAN DITERBITKAN${loc ? ` [${loc}]` : ""}`;
        case "PREPARING":
            return `SEDANG DISIAPKAN & LOADING DI GUDANG${loc ? ` [${loc}]` : ""}${actor ? ` — PIC: ${actor.toUpperCase()}` : ""}`;
        case "ON_DELIVERY":
            return `DALAM PERJALANAN / DIKIRIM ARMADA${actor ? ` [${actor.toUpperCase()}]` : ""}${loc ? ` — ${loc}` : ""}`;
        case "ARRIVED":
            return `TIBA DI LOKASI CUSTOMER / PROSES BONGKAR${loc ? ` [${loc}]` : ""}`;
        case "DELIVERED": {
            const parts = [actor || "CUSTOMER", ts, loc].filter(Boolean);
            return `DITERIMA OLEH [${parts.join(" | ")}]`;
        }
        case "DELAYED":
            return `TERTUNDA / KENDALA PENGIRIMAN${loc ? ` [${loc}]` : ""}`;
        default:
            return `UPDATE STATUS PENGIRIMAN${loc ? ` [${loc}]` : ""}`;
    }
}

function serializeDeliveryTracking(d: any) {
    const warehouseName = (d.warehouse?.name || "GUDANG CIBINONG").toUpperCase();
    const totalQty = (d.items || []).reduce((sum: number, i: any) => sum + Number(i.quantity || 0), 0);
    const itemsSummary = (d.items || []).map((i: any) => ({
        id: i.id,
        name: i.product?.name || "Produk",
        sku: i.product?.sku || "-",
        quantity: Number(i.quantity || 0),
        uom: i.uom || i.product?.uom || "KARTON",
    }));

    const timeline: Array<{
        id: string;
        status: string;
        title: string;
        location: string | null;
        actorName: string | null;
        notes: string | null;
        eventTime: string;
        operatorName: string | null;
        isSystem: boolean;
    }> = [];

    // 1. Automatic milestone: Sales Order created (if linked)
    if (d.order?.orderNumber) {
        const orderTime = d.order.createdAt || d.order.date || d.createdAt;
        timeline.push({
            id: `sys-so-${d.id}`,
            status: "ORDER_CONFIRMED",
            title: `PO / PESANAN DIKONFIRMASI [${d.order.orderNumber}]`,
            location: warehouseName,
            actorName: d.salesPerson ? `SALES ${d.salesPerson}` : null,
            notes: d.order.proformaNumber ? `Ref PI: ${d.order.proformaNumber}` : null,
            eventTime: new Date(orderTime).toISOString(),
            operatorName: d.createdBy?.name || "System",
            isSystem: true,
        });
    }

    // 2. Automatic milestone: Surat Jalan issued
    const sjTime = d.createdAt || d.date;
    timeline.push({
        id: `sys-sj-${d.id}`,
        status: "ISSUED",
        title: `SURAT JALAN DITERBITKAN AT [${warehouseName}]`,
        location: warehouseName,
        actorName: d.vehicleNumber || null,
        notes: `No. SJ: ${d.deliveryNumber}${d.invoiceNumber ? ` • Inv: ${d.invoiceNumber}` : ""}${d.vehicleNumber ? ` • Armada: ${d.vehicleNumber}` : ""}`,
        eventTime: new Date(sjTime).toISOString(),
        operatorName: d.createdBy?.name || "Admin",
        isSystem: true,
    });

    // 3. Recorded field checkpoints (chronological)
    const dbEvents = [...(d.trackingEvents || [])].sort(
        (a: any, b: any) => new Date(a.eventTime).getTime() - new Date(b.eventTime).getTime()
    );
    for (const ev of dbEvents) {
        timeline.push({
            id: ev.id,
            status: ev.status,
            title: ev.title,
            location: ev.location || null,
            actorName: ev.actorName || null,
            notes: ev.notes || null,
            eventTime: new Date(ev.eventTime).toISOString(),
            operatorName: ev.createdBy?.name || "Staff",
            isSystem: false,
        });
    }

    const latestEvent = timeline[timeline.length - 1];

    return {
        id: d.id,
        deliveryNumber: d.deliveryNumber,
        invoiceNumber: d.invoiceNumber || null,
        poNumber: d.poNumber || d.order?.orderNumber || null,
        buyerName: d.buyerName || "-",
        recipient: d.recipient || "-",
        salesPerson: d.salesPerson || "-",
        vehicleNumber: d.vehicleNumber || "-",
        warehouseName,
        date: d.date ? new Date(d.date).toISOString() : new Date(d.createdAt).toISOString(),
        createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : null,
        paymentStatus: d.paymentStatus || "PENDING",
        deliveryStatus: (d.deliveryStatus || "ISSUED") as DeliveryStage,
        totalQty,
        items: itemsSummary,
        latestEventTime: latestEvent?.eventTime || new Date(sjTime).toISOString(),
        latestEventTitle: latestEvent?.title || "SURAT JALAN DITERBITKAN",
        timeline,
    };
}

export async function getShipmentTrackingsService(params?: {
    search?: string;
    status?: string;
    limit?: number;
}) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const search = (params?.search || "").trim();
    const status = (params?.status || "ALL").trim().toUpperCase();
    const limit = Math.min(Math.max(Number(params?.limit) || 35, 1), 100);

    const where: any = { isVoid: false };
    if (status && status !== "ALL") {
        where.deliveryStatus = status;
    }
    if (search) {
        where.OR = [
            { deliveryNumber: { contains: search, mode: "insensitive" } },
            { invoiceNumber: { contains: search, mode: "insensitive" } },
            { poNumber: { contains: search, mode: "insensitive" } },
            { buyerName: { contains: search, mode: "insensitive" } },
            { recipient: { contains: search, mode: "insensitive" } },
            { vehicleNumber: { contains: search, mode: "insensitive" } },
            { order: { orderNumber: { contains: search, mode: "insensitive" } } },
        ];
    }

    const [deliveries, statusGroups] = await Promise.all([
        prisma.salesDelivery.findMany({
            where,
            take: limit,
            orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
            select: {
                id: true,
                deliveryNumber: true,
                invoiceNumber: true,
                poNumber: true,
                buyerName: true,
                recipient: true,
                salesPerson: true,
                vehicleNumber: true,
                date: true,
                createdAt: true,
                paymentStatus: true,
                deliveryStatus: true,
                warehouse: { select: { name: true } },
                createdBy: { select: { name: true } },
                order: {
                    select: {
                        orderNumber: true,
                        proformaNumber: true,
                        date: true,
                        createdAt: true,
                    },
                },
                items: {
                    select: {
                        id: true,
                        quantity: true,
                        uom: true,
                        product: { select: { name: true, sku: true, uom: true } },
                    },
                },
                trackingEvents: {
                    orderBy: { eventTime: "asc" },
                    select: {
                        id: true,
                        status: true,
                        title: true,
                        location: true,
                        actorName: true,
                        notes: true,
                        eventTime: true,
                        createdBy: { select: { name: true } },
                    },
                },
            },
        }),
        prisma.salesDelivery
            .groupBy({
                by: ["deliveryStatus"],
                where: {
                    isVoid: false,
                    date: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
                },
                _count: { _all: true },
            })
            .catch(() => []),
    ]);

    const counts: Record<string, number> = {
        ALL: 0,
        ISSUED: 0,
        PREPARING: 0,
        ON_DELIVERY: 0,
        ARRIVED: 0,
        DELIVERED: 0,
        DELAYED: 0,
    };
    for (const grp of statusGroups as any[]) {
        const key = String(grp.deliveryStatus || "ISSUED");
        const c = Number(grp._count?._all || 0);
        counts[key] = (counts[key] || 0) + c;
        counts.ALL += c;
    }

    return {
        shipments: deliveries.map(serializeDeliveryTracking),
        counts,
    };
}

export async function addDeliveryTrackingEventService(
    data: {
        deliveryId: string;
        status: DeliveryStage;
        title?: string;
        location?: string;
        actorName?: string;
        notes?: string;
        eventTime?: string | Date;
    },
    userId: string
) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const validStatuses: DeliveryStage[] = [
        "ISSUED",
        "PREPARING",
        "ON_DELIVERY",
        "ARRIVED",
        "DELIVERED",
        "DELAYED",
    ];
    if (!validStatuses.includes(data.status)) {
        throw new Error("Status pengiriman tidak valid.");
    }

    const delivery = await prisma.salesDelivery.findUnique({
        where: { id: data.deliveryId },
        include: { warehouse: { select: { name: true } } },
    });
    if (!delivery || delivery.isVoid) {
        throw new Error("Surat Jalan tidak ditemukan atau sudah dibatalkan.");
    }

    const eventTime = data.eventTime ? new Date(data.eventTime) : new Date();
    const safeTime = isNaN(eventTime.getTime()) ? new Date() : eventTime;
    const defaultLoc =
        data.status === "PREPARING" || data.status === "ISSUED"
            ? delivery.warehouse?.name || "GUDANG CIBINONG"
            : data.status === "ARRIVED" || data.status === "DELIVERED"
            ? delivery.buyerName
            : "";
    const location = (data.location ?? defaultLoc).trim() || null;
    const actorName = (data.actorName || "").trim() || null;
    const notes = (data.notes || "").trim() || null;
    const title =
        (data.title || "").trim() ||
        buildDefaultTrackingTitle(data.status, location, actorName, safeTime);

    const updated = await prisma.$transaction(async (tx: any) => {
        await tx.deliveryTrackingEvent.create({
            data: {
                deliveryId: data.deliveryId,
                status: data.status,
                title,
                location,
                actorName,
                notes,
                eventTime: safeTime,
                createdById: userId,
            },
        });

        return await tx.salesDelivery.update({
            where: { id: data.deliveryId },
            data: { deliveryStatus: data.status },
            select: {
                id: true,
                deliveryNumber: true,
                invoiceNumber: true,
                poNumber: true,
                buyerName: true,
                recipient: true,
                salesPerson: true,
                vehicleNumber: true,
                date: true,
                createdAt: true,
                paymentStatus: true,
                deliveryStatus: true,
                warehouse: { select: { name: true } },
                createdBy: { select: { name: true } },
                order: {
                    select: {
                        orderNumber: true,
                        proformaNumber: true,
                        date: true,
                        createdAt: true,
                    },
                },
                items: {
                    select: {
                        id: true,
                        quantity: true,
                        uom: true,
                        product: { select: { name: true, sku: true, uom: true } },
                    },
                },
                trackingEvents: {
                    orderBy: { eventTime: "asc" },
                    select: {
                        id: true,
                        status: true,
                        title: true,
                        location: true,
                        actorName: true,
                        notes: true,
                        eventTime: true,
                        createdBy: { select: { name: true } },
                    },
                },
            },
        });
    });

    try {
        revalidatePath("/");
        revalidatePath("/delivery");
        revalidatePath("/sales");
    } catch {}

    return {
        success: true,
        shipment: serializeDeliveryTracking(updated),
    };
}

export async function deleteDeliveryTrackingEventService(eventId: string) {
    const { getPrisma } = require("@/lib/prisma");
    const prisma = getPrisma();

    const event = await prisma.deliveryTrackingEvent.findUnique({
        where: { id: eventId },
        select: { id: true, deliveryId: true },
    });
    if (!event) throw new Error("Riwayat status tidak ditemukan.");

    const updated = await prisma.$transaction(async (tx: any) => {
        await tx.deliveryTrackingEvent.delete({ where: { id: eventId } });
        const latestRemaining = await tx.deliveryTrackingEvent.findFirst({
            where: { deliveryId: event.deliveryId },
            orderBy: { eventTime: "desc" },
            select: { status: true },
        });
        const nextStatus = latestRemaining?.status || "ISSUED";

        return await tx.salesDelivery.update({
            where: { id: event.deliveryId },
            data: { deliveryStatus: nextStatus },
            select: {
                id: true,
                deliveryNumber: true,
                invoiceNumber: true,
                poNumber: true,
                buyerName: true,
                recipient: true,
                salesPerson: true,
                vehicleNumber: true,
                date: true,
                createdAt: true,
                paymentStatus: true,
                deliveryStatus: true,
                warehouse: { select: { name: true } },
                createdBy: { select: { name: true } },
                order: {
                    select: {
                        orderNumber: true,
                        proformaNumber: true,
                        date: true,
                        createdAt: true,
                    },
                },
                items: {
                    select: {
                        id: true,
                        quantity: true,
                        uom: true,
                        product: { select: { name: true, sku: true, uom: true } },
                    },
                },
                trackingEvents: {
                    orderBy: { eventTime: "asc" },
                    select: {
                        id: true,
                        status: true,
                        title: true,
                        location: true,
                        actorName: true,
                        notes: true,
                        eventTime: true,
                        createdBy: { select: { name: true } },
                    },
                },
            },
        });
    });

    try {
        revalidatePath("/");
        revalidatePath("/delivery");
    } catch {}

    return {
        success: true,
        shipment: serializeDeliveryTracking(updated),
    };
}
