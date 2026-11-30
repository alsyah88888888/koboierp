import { getPrisma } from "@/lib/prisma";

import { DocumentLayout } from "@/components/print/DocumentLayout";
import { format } from "date-fns";
import { formatCurrency, formatNumber, serializeDecimal } from "@/lib/utils";

import { headers } from "next/headers";

export default async function PurchaseRequestPrintPage({ params }: { params: Promise<{ id: string }> }) {
    // Force dynamic rendering to skip build-time DB check
    await headers();
    
    const prisma = getPrisma();
    const { id } = await params;

    const request = await prisma.purchaseRequest.findUnique({
        where: { id },
        include: {
            items: true,
            requestedBy: true,
            approvedBy: true,
            verifiedBy: true
        }
    }).then((res: any) => serializeDecimal(res));

    if (!request) return <div>Data not found</div>;

    const warehouse = request.warehouseId ? await prisma.warehouse.findUnique({
        where: { id: request.warehouseId },
        select: { name: true, location: true }
    }).catch(() => null) : null;

    const isPembelian = request.category === "PEMBELIAN" || Boolean(request.vendorName) || String(request.number || "").includes("KB-PR-LPB");

    const taxRate = Number(request.taxRate || 0);
    const totalDiscount = Number(request.totalDiscount || 0);

    let totalGrossDpp = 0;
    request.items.forEach((item: any) => {
        const qty = Number(item.quantity) || 0;
        const price = Number(item.estimatedPrice) || 0;
        const disc = Number(item.discount) || 0;
        totalGrossDpp += (qty * price) - disc;
    });

    const dpp = Math.max(0, totalGrossDpp - totalDiscount);
    const taxAmount = taxRate > 0 
        ? (taxRate === 12 ? Math.round(dpp * 11 / 12 * 0.12) : Math.round(dpp * (taxRate / 100))) 
        : 0;
    const grandTotalIncPpn = dpp + taxAmount;

    const getStatusLabel = (status: string) => {
        switch (status) {
            case "PENDING": return "Menunggu Admin";
            case "APPROVED_BY_ADMIN": return "Menunggu Finance";
            case "VERIFIED_BY_FINANCE": return "Terverifikasi";
            case "EXECUTED": return "Terbayar";
            case "REJECTED": return "Ditolak";
            default: return status;
        }
    };

    return (
        <DocumentLayout
            title={isPembelian ? "PENGAJUAN PEMBELIAN" : "PENGAJUAN BIAYA OPERASIONAL"}
            docNumber={request.number}
            date={format(new Date(request.date || request.createdAt), "dd MMM yyyy")}
            headerInfo={
                <div className="grid grid-cols-2 gap-8 text-xs">
                    <div className="space-y-2.5">
                        {/* Status diubah menjadi NAMA SUPPLIER untuk PO Pembelian */}
                        <div className="flex gap-4 items-baseline">
                            <span className="font-bold text-slate-400 uppercase w-32 shrink-0">
                                {isPembelian ? "Nama Supplier:" : "Keperluan:"}
                            </span>
                            <span className="font-black text-slate-900 uppercase text-sm">
                                {request.vendorName || (isPembelian ? "-" : (request.category || "OPERASIONAL"))}
                            </span>
                        </div>
                        <div className="flex gap-4 items-baseline">
                            <span className="font-bold text-slate-400 uppercase w-32 shrink-0">Pemohon:</span>
                            <span className="font-black text-slate-900">{request.requestedBy?.name || "-"}</span>
                        </div>
                        {request.salesPerson && request.salesPerson !== "-" && (
                            <div className="flex gap-4 items-baseline">
                                <span className="font-bold text-slate-400 uppercase w-32 shrink-0">Sales / PIC:</span>
                                <span className="font-black text-slate-800 uppercase">{request.salesPerson}</span>
                            </div>
                        )}
                        {warehouse && (
                            <div className="flex gap-4 items-baseline">
                                <span className="font-bold text-slate-400 uppercase w-32 shrink-0">Gudang Tujuan:</span>
                                <span className="font-black text-slate-800 uppercase">{warehouse.name}</span>
                            </div>
                        )}
                    </div>
                    <div className="space-y-2.5 text-right">
                        <div className="flex justify-end gap-4 items-baseline">
                            <span className="font-bold text-slate-400 uppercase">Status:</span>
                            <span className="font-black text-slate-800 uppercase text-xs">
                                {getStatusLabel(request.status)}
                            </span>
                        </div>
                        <div className="flex justify-end gap-4 items-baseline">
                            <span className="font-bold text-slate-400 uppercase">Disetujui Oleh:</span>
                            <span className="font-black text-slate-900 uppercase text-[11px]">{request.approvedBy?.name || "-"}</span>
                        </div>
                        <div className="flex justify-end gap-4 items-baseline">
                            <span className="font-bold text-slate-400 uppercase">Diverifikasi Oleh:</span>
                            <span className="font-black text-slate-900 uppercase text-[11px]">{request.verifiedBy?.name || "-"}</span>
                        </div>
                    </div>
                </div>
            }
        >
            <table className="w-full border-collapse border-2 border-slate-900 mb-4">
                <thead>
                    <tr className="bg-slate-50 uppercase text-[10px] font-black">
                        <th className="border-2 border-slate-900 p-2 text-center w-10">No</th>
                        <th className="border-2 border-slate-900 p-2 text-left">Deskripsi Barang / Kebutuhan</th>
                        <th className="border-2 border-slate-900 p-2 text-center w-20">Qty</th>
                        <th className="border-2 border-slate-900 p-2 text-center w-20">Satuan</th>
                        <th className="border-2 border-slate-900 p-2 text-right w-32">Harga (DPP)</th>
                        <th className="border-2 border-slate-900 p-2 text-right w-36">Total DPP</th>
                    </tr>
                </thead>
                <tbody className="text-[11px] font-bold">
                    {request.items.map((item: any, idx: number) => {
                        const qty = Number(item.quantity) || 0;
                        const price = Number(item.estimatedPrice) || 0;
                        const disc = Number(item.discount) || 0;
                        const lineTotal = (qty * price) - disc;
                        return (
                            <tr key={idx}>
                                <td className="border-2 border-slate-900 p-2.5 text-center">{idx + 1}</td>
                                <td className="border-2 border-slate-900 p-2.5 uppercase font-black text-slate-900">
                                    {item.itemName}
                                </td>
                                <td className="border-2 border-slate-900 p-2.5 text-center font-mono">{formatNumber(qty)}</td>
                                <td className="border-2 border-slate-900 p-2.5 text-center uppercase text-[10px] text-slate-600">
                                    {item.uom || "KARTON"}
                                </td>
                                <td className="border-2 border-slate-900 p-2.5 text-right font-mono font-medium">
                                    {formatCurrency(price)}
                                </td>
                                <td className="border-2 border-slate-900 p-2.5 text-right font-mono font-black">
                                    {formatCurrency(Math.round(lineTotal))}
                                </td>
                            </tr>
                        );
                    })}
                    {[...Array(Math.max(0, 3 - request.items.length))].map((_, i) => (
                        <tr key={i} className="h-8">
                            <td className="border-2 border-slate-900"></td>
                            <td className="border-2 border-slate-900"></td>
                            <td className="border-2 border-slate-900"></td>
                            <td className="border-2 border-slate-900"></td>
                            <td className="border-2 border-slate-900"></td>
                            <td className="border-2 border-slate-900"></td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <div className="grid grid-cols-12 gap-4 mt-4">
                {/* Kolom Kiri: Catatan & Ketentuan Pajak */}
                <div className="col-span-7">
                    {request.notes && (
                        <div className="mb-3">
                            <span className="text-[10px] font-black uppercase text-slate-400 tracking-widest block mb-1">
                                Catatan Tambahan:
                            </span>
                            <div className="border border-slate-300 p-2.5 bg-slate-50 text-[11px] font-medium italic rounded">
                                {request.notes}
                            </div>
                        </div>
                    )}
                    {isPembelian && (
                        <div className="border border-slate-200 p-2.5 rounded bg-slate-50/60 text-[10px] text-slate-600 space-y-1">
                            <div className="font-black uppercase tracking-wider text-slate-700">Ketentuan Perpajakan:</div>
                            <div>• Tarif Pajak: <span className="font-bold font-mono text-slate-900">{taxRate > 0 ? `PPN ${taxRate}%` : "Non-PKP (0%)"}</span></div>
                            <div>• Status Pembelian: <span className="font-bold text-slate-900">Termasuk Pajak Pertambahan Nilai (Inc. PPN)</span></div>
                        </div>
                    )}
                </div>

                {/* Kolom Kanan: Rincian Keuangan (DPP, Diskon, PPN, Total Inc. PPN) */}
                <div className="col-span-5 flex justify-end">
                    <div className="w-full border-2 border-slate-900 bg-slate-50 overflow-hidden rounded-lg shadow-sm">
                        <div className="p-3 space-y-2 text-xs">
                            <div className="flex justify-between items-center font-bold text-slate-700">
                                <span className="uppercase tracking-wider text-[11px]">Total DPP (Netto):</span>
                                <span className="font-mono text-slate-900">{formatCurrency(dpp)}</span>
                            </div>
                            {totalDiscount > 0 && (
                                <div className="flex justify-between items-center font-bold text-rose-600">
                                    <span className="uppercase tracking-wider text-[11px]">Diskon Nota:</span>
                                    <span className="font-mono">- {formatCurrency(totalDiscount)}</span>
                                </div>
                            )}
                            <div className="flex justify-between items-center font-bold text-slate-700">
                                <span className="uppercase tracking-wider text-[11px]">PPN ({taxRate}%):</span>
                                <span className="font-mono text-slate-900">
                                    {taxRate > 0 ? formatCurrency(taxAmount) : "Rp 0 (Non-PKP)"}
                                </span>
                            </div>
                        </div>
                        <div className="p-3.5 bg-slate-900 text-white flex justify-between items-center border-t-2 border-slate-900">
                            <span className="text-xs font-black uppercase tracking-wider">
                                Total Estimasi (Inc. PPN):
                            </span>
                            <span className="text-xl font-black font-mono text-emerald-400">
                                {formatCurrency(grandTotalIncPpn)}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            <div className="mt-4 text-[11px] font-bold text-slate-400 italic">
                * Dokumen ini adalah dokumen pengajuan resmi. Nilai akhir bergantung pada faktur pembelian aktual dari supplier.
            </div>
        </DocumentLayout>
    );
}
