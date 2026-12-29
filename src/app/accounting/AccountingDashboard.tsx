"use client";

import { useState, useEffect, useRef } from "react";
import { format } from "date-fns";
import { FileText, Calculator, BarChart3, Scale, Search, Download, TrendingUp, TrendingDown, CheckCircle2, AlertTriangle, Calendar } from "lucide-react";
import { formatCurrency, cn } from "@/lib/utils";
import { exportMultiSheetToExcel } from "@/lib/excel";

const MONTH_NAMES = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

export function AccountingDashboard({ initialReport, canViewBankBalances = true }: { initialReport: any; canViewBankBalances?: boolean }) {
    const [activeTab, setActiveTab] = useState<"JOURNAL" | "LEDGER" | "PNL" | "BALANCE">("PNL");
    const [isClient, setIsClient] = useState(false);
    const [report, setReport] = useState<any>(initialReport);
    const [isLoading, setIsLoading] = useState(false);

    const [mode, setMode] = useState<"MONTH" | "YEAR">(initialReport?.period?.mode || "MONTH");
    const [selectedMonth, setSelectedMonth] = useState<number>(initialReport?.period?.month || (new Date().getMonth() + 1));
    const [selectedYear, setSelectedYear] = useState<number>(initialReport?.period?.year || new Date().getFullYear());
    const [selectedAccountId, setSelectedAccountId] = useState<string>(initialReport?.selectedAccountId || initialReport?.accounts?.[0]?.id || "");
    const [journalSearch, setJournalSearch] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const isInitialMount = useRef(true);

    useEffect(() => {
        setIsClient(true);
    }, []);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(journalSearch.trim()), 350);
        return () => clearTimeout(t);
    }, [journalSearch]);

    useEffect(() => {
        if (isInitialMount.current) {
            isInitialMount.current = false;
            return;
        }
        const controller = new AbortController();
        const params = new URLSearchParams();
        params.set("mode", mode);
        params.set("year", String(selectedYear));
        if (mode === "MONTH") params.set("month", String(selectedMonth));
        if (selectedAccountId) params.set("accountId", selectedAccountId);
        if (debouncedSearch) params.set("search", debouncedSearch);

        setIsLoading(true);
        fetch(`/api/accounting/report?${params.toString()}`, { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data) setReport(data);
            })
            .catch((err) => {
                if (err?.name !== "AbortError") console.error("Failed to fetch accounting report:", err);
            })
            .finally(() => {
                if (!controller.signal.aborted) setIsLoading(false);
            });

        return () => controller.abort();
    }, [mode, selectedMonth, selectedYear, selectedAccountId, debouncedSearch]);

    const accounts: any[] = report?.accounts || [];
    const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0];

    const revenueAccounts: any[] = report?.pnl?.revenueAccounts || [];
    const expenseAccounts: any[] = report?.pnl?.expenseAccounts || [];
    const totalRevenue = Number(report?.pnl?.totalRevenue || 0);
    const totalExpense = Number(report?.pnl?.totalExpense || 0);
    const netIncome = Number(report?.pnl?.netIncome || 0);

    const assetAccounts: any[] = report?.balanceSheet?.assetAccounts || [];
    const liabilityAccounts: any[] = report?.balanceSheet?.liabilityAccounts || [];
    const equityAccounts: any[] = report?.balanceSheet?.equityAccounts || [];
    const cumulativeNetIncome = Number(report?.balanceSheet?.cumulativeNetIncome || 0);
    const totalAsset = Number(report?.balanceSheet?.totalAsset || 0);
    const totalLiability = Number(report?.balanceSheet?.totalLiability || 0);
    const totalEquity = Number(report?.balanceSheet?.totalEquity || 0);
    const balanceDiff = Number(report?.balanceSheet?.balanceDiff || 0);
    const isBalanced = Math.abs(balanceDiff) < 1;

    const openingBalance = Number(report?.ledger?.openingBalance || 0);
    const openingCount = Number(report?.ledger?.openingCount || 0);
    const ledgerJournals: any[] = report?.ledger?.entries || [];

    const journalEntries: any[] = report?.journal?.entries || [];
    const periodTotalDebit = Number(report?.journal?.totalDebit || 0);
    const periodTotalCredit = Number(report?.journal?.totalCredit || 0);
    const periodJournalCount = Number(report?.journal?.totalCount || 0);
    const journalDiff = periodTotalDebit - periodTotalCredit;
    const isJournalBalanced = Math.abs(journalDiff) < 1;

    const periodLabel = mode === "YEAR"
        ? `Tahun ${selectedYear}`
        : `${MONTH_NAMES[selectedMonth - 1] || ""} ${selectedYear}`;
    const periodSlug = mode === "YEAR"
        ? `Tahun_${selectedYear}`
        : `${MONTH_NAMES[selectedMonth - 1] || selectedMonth}_${selectedYear}`;

    const describeAccountSource = (acc: any, scope: "PERIOD" | "CUMULATIVE") => {
        const scopeText = scope === "PERIOD" ? `periode ${periodLabel}` : `akumulasi s.d. akhir ${periodLabel}`;
        const cnt = Number(acc.txCount || 0);
        const formula = acc.type === "ASSET" || acc.type === "EXPENSE" ? "Debit - Kredit" : "Kredit - Debit";
        const hints: Record<string, string> = {
            "101": "Kas Tunai / Petty Cash (mutasi kas operasional & penyesuaian saldo kas)",
            "104": "Persediaan Barang Dagang (LPB pembelian masuk dikurangi HPP FIFO keluar)",
            "105": "Piutang Usaha / Pelanggan (tagihan penjualan dikurangi pelunasan piutang)",
            "106": "Mutasi rekening Bank BCA Non PKP 5475036678",
            "107": "Mutasi rekening Bank BCA Non PKP 5720867461",
            "108": "Mutasi rekening Bank BCA PKP 6825671718",
            "109": "Sisa Plafon Overdraft (OD) Maybank PKP 2736001269",
            "111": "Kelebihan bayar / deposit ke supplier (LPB)",
            "112": "PPN Masukan 11% dari pembelian barang (LPB)",
            "201": "Hutang Usaha / Supplier (LPB belum lunas dikurangi pelunasan)",
            "202": "PPN Keluaran 11% dari penjualan barang (SJ/Faktur)",
            "205": "Kelebihan bayar / deposit dari pelanggan (AR)",
            "206": "Pemakaian fasilitas Pinjaman Rekening Koran (OD) Maybank 269",
            "301": "Modal Disetor pemilik perusahaan",
            "302": "Laba Ditahan & penyesuaian rekonsiliasi saldo",
            "401": "Pendapatan Penjualan bersih (DPP sebelum PPN) dari faktur/SJ terkonfirmasi",
            "402": "Potongan / diskon penjualan kepada pelanggan",
            "403": "Retur penjualan yang terverifikasi",
            "501": "Harga Pokok Penjualan (HPP) FIFO otomatis dari LotAllocation Surat Jalan non-VOID",
            "504": "Biaya angkut / ongkir pembelian",
            "601": "Biaya operasional harian (BBM, tol, parkir, kirim, TKBM)",
            "602": "Biaya gaji, upah, dan tunjangan karyawan",
            "603": "Biaya utilitas (listrik, air, internet/WiFi)",
            "604": "Biaya pemasaran, promosi, dan fee",
            "605": "Biaya sewa bangunan / gudang",
            "606": "Biaya penyusutan aset tetap",
            "607": "Biaya operasional lain-lain",
            "608": "Biaya pembelian inventaris",
        };
        const base = hints[acc.code] || `Jurnal akun ${acc.code} - ${acc.name}`;
        return `${base} | Rumus: ${formula} (${scopeText}, ${cnt} baris jurnal)`;
    };

    const detectJournalSource = (desc: string) => {
        const d = String(desc || "");
        if (/HPP Penjualan|Persediaan Keluar/i.test(d)) return "Otomatis FIFO Surat Jalan (SalesDelivery + LotAllocation)";
        if (/Piutang Penjualan|Pendapatan Penjualan|Penjualan Tunai|PPN Keluaran|Pelunasan Piutang|Terima DP/i.test(d)) return "Modul Penjualan & Pelunasan AR (SalesDelivery)";
        if (/Persediaan \(|Hutang Pembelian|Pembelian Tunai|PPN Masukan|Pelunasan.*Hutang|DP Hutang/i.test(d)) return "Modul Pembelian & Pelunasan AP (GoodsReceipt / LPB)";
        if (/Retur/i.test(d)) return "Modul Retur Penjualan / Pembelian";
        if (/PR:|KB-PR-/i.test(d)) return "Modul Pengajuan & Operasional (PurchaseRequest)";
        if (/Saldo Awal|Rekonsiliasi/i.test(d)) return "Jurnal Saldo Awal / Rekonsiliasi Akuntansi";
        return "Transaksi Keuangan / Operasional (FinanceTransaction)";
    };

    const handleExport = () => {
        if (activeTab === "PNL") {
            const summaryRows = [
                ...revenueAccounts.map((a) => ({
                    Kategori: "Pendapatan",
                    Kode: a.code,
                    Akun: a.name,
                    Total_Debit: Math.round(a.debit || 0),
                    Total_Kredit: Math.round(a.credit || 0),
                    Saldo: Math.round(a.balance),
                    Jumlah_Jurnal: a.txCount || 0,
                    Sumber_Data_dan_Rumus: describeAccountSource(a, "PERIOD"),
                })),
                {
                    Kategori: "TOTAL PENDAPATAN",
                    Kode: "-",
                    Akun: `Subtotal Pendapatan (${periodLabel})`,
                    Total_Debit: Math.round(revenueAccounts.reduce((s, a) => s + (a.debit || 0), 0)),
                    Total_Kredit: Math.round(revenueAccounts.reduce((s, a) => s + (a.credit || 0), 0)),
                    Saldo: Math.round(totalRevenue),
                    Jumlah_Jurnal: revenueAccounts.reduce((s, a) => s + (a.txCount || 0), 0),
                    Sumber_Data_dan_Rumus: "Penjumlahan saldo seluruh akun kategori Pendapatan (INCOME)",
                },
                ...expenseAccounts.map((a) => ({
                    Kategori: "Beban",
                    Kode: a.code,
                    Akun: a.name,
                    Total_Debit: Math.round(a.debit || 0),
                    Total_Kredit: Math.round(a.credit || 0),
                    Saldo: Math.round(a.balance),
                    Jumlah_Jurnal: a.txCount || 0,
                    Sumber_Data_dan_Rumus: describeAccountSource(a, "PERIOD"),
                })),
                {
                    Kategori: "TOTAL BEBAN",
                    Kode: "-",
                    Akun: `Subtotal Beban (${periodLabel})`,
                    Total_Debit: Math.round(expenseAccounts.reduce((s, a) => s + (a.debit || 0), 0)),
                    Total_Kredit: Math.round(expenseAccounts.reduce((s, a) => s + (a.credit || 0), 0)),
                    Saldo: Math.round(totalExpense),
                    Jumlah_Jurnal: expenseAccounts.reduce((s, a) => s + (a.txCount || 0), 0),
                    Sumber_Data_dan_Rumus: "Penjumlahan saldo seluruh akun kategori Beban (EXPENSE: 501 HPP + 504 + 601-608)",
                },
                {
                    Kategori: "LABA/RUGI BERSIH",
                    Kode: "=",
                    Akun: periodLabel,
                    Total_Debit: "",
                    Total_Kredit: "",
                    Saldo: Math.round(netIncome),
                    Jumlah_Jurnal: "",
                    Sumber_Data_dan_Rumus: "Rumus: Total Pendapatan - Total Beban (cek rincian transaksi di Sheet Rincian_Sumber_Jurnal)",
                },
            ];

            const pnlDetailRows = journalEntries
                .filter((j) => j.account?.type === "INCOME" || j.account?.type === "EXPENSE")
                .map((j) => {
                    const amt = Math.round(Number(j.amount || 0));
                    const isInc = j.account?.type === "INCOME";
                    const netEffect = isInc ? (j.type === "CREDIT" ? amt : -amt) : (j.type === "DEBIT" ? amt : -amt);
                    return {
                        Tanggal: format(new Date(j.date), "dd/MM/yyyy HH:mm"),
                        Kode_Akun: j.account?.code || "",
                        Nama_Akun: j.account?.name || "",
                        Kategori: isInc ? "Pendapatan" : "Beban",
                        Debit: j.type === "DEBIT" ? amt : 0,
                        Kredit: j.type === "CREDIT" ? amt : 0,
                        Dampak_Ke_Saldo_Akun: netEffect,
                        Deskripsi_Dokumen: j.description || "",
                        Sumber_Modul: detectJournalSource(j.description),
                    };
                });

            const notesRows = [
                { Keterangan: "Perusahaan", Penjelasan: "PT. Kola Borasi Indonesia" },
                { Keterangan: "Jenis Laporan", Penjelasan: `Laporan Laba Rugi (${periodLabel})` },
                { Keterangan: "Sumber Data Utama", Penjelasan: "Tabel JournalEntry di database ERP (agregasi penuh tanpa pemotongan baris)" },
                { Keterangan: "Perlakuan PPN", Penjelasan: "Pendapatan (401) mencatat nilai DPP sebelum PPN sesuai standar akuntansi; PPN dipisah ke akun 202 (PPN Keluaran) dan 112 (PPN Masukan)." },
                { Keterangan: "Perhitungan HPP (501)", Penjelasan: "Dihitung otomatis berbasis FIFO (LotAllocation) dari setiap Surat Jalan penjualan aktif (non-VOID)." },
                { Keterangan: "Cara Audit / Cek Silang", Penjelasan: "Buka Sheet 'Rincian_Sumber_Jurnal', filter berdasarkan Kode_Akun, lalu jumlahkan kolom Dampak_Ke_Saldo_Akun — hasilnya sama persis dengan kolom Saldo di Sheet 1." },
            ];

            exportMultiSheetToExcel(
                [
                    { name: "Ringkasan_Laba_Rugi", data: summaryRows },
                    { name: "Rincian_Sumber_Jurnal", data: pnlDetailRows.length > 0 ? pnlDetailRows : [{ Info: "Tidak ada jurnal Pendapatan/Beban pada periode ini." }] },
                    { name: "Penjelasan_Sumber", data: notesRows },
                ],
                `Laba_Rugi_${periodSlug}`
            );
        } else if (activeTab === "BALANCE") {
            const summaryRows = [
                ...assetAccounts.map((a) => ({
                    Kategori: "Aset",
                    Kode: a.code,
                    Akun: a.name,
                    Akumulasi_Debit: Math.round(a.debit || 0),
                    Akumulasi_Kredit: Math.round(a.credit || 0),
                    Saldo_Akhir: Math.round(a.balance),
                    Jumlah_Jurnal: a.txCount || 0,
                    Sumber_Data_dan_Rumus: describeAccountSource(a, "CUMULATIVE"),
                })),
                {
                    Kategori: "TOTAL ASET",
                    Kode: "-",
                    Akun: `Posisi s.d. akhir ${periodLabel}`,
                    Akumulasi_Debit: Math.round(assetAccounts.reduce((s, a) => s + (a.debit || 0), 0)),
                    Akumulasi_Kredit: Math.round(assetAccounts.reduce((s, a) => s + (a.credit || 0), 0)),
                    Saldo_Akhir: Math.round(totalAsset),
                    Jumlah_Jurnal: assetAccounts.reduce((s, a) => s + (a.txCount || 0), 0),
                    Sumber_Data_dan_Rumus: "Penjumlahan seluruh saldo akun Aset (101-121)",
                },
                ...liabilityAccounts.map((a) => ({
                    Kategori: "Kewajiban",
                    Kode: a.code,
                    Akun: a.name,
                    Akumulasi_Debit: Math.round(a.debit || 0),
                    Akumulasi_Kredit: Math.round(a.credit || 0),
                    Saldo_Akhir: Math.round(a.balance),
                    Jumlah_Jurnal: a.txCount || 0,
                    Sumber_Data_dan_Rumus: describeAccountSource(a, "CUMULATIVE"),
                })),
                {
                    Kategori: "TOTAL KEWAJIBAN",
                    Kode: "-",
                    Akun: `Posisi s.d. akhir ${periodLabel}`,
                    Akumulasi_Debit: Math.round(liabilityAccounts.reduce((s, a) => s + (a.debit || 0), 0)),
                    Akumulasi_Kredit: Math.round(liabilityAccounts.reduce((s, a) => s + (a.credit || 0), 0)),
                    Saldo_Akhir: Math.round(totalLiability),
                    Jumlah_Jurnal: liabilityAccounts.reduce((s, a) => s + (a.txCount || 0), 0),
                    Sumber_Data_dan_Rumus: "Penjumlahan seluruh saldo akun Kewajiban (201-206)",
                },
                ...equityAccounts.map((a) => ({
                    Kategori: "Ekuitas",
                    Kode: a.code,
                    Akun: a.name,
                    Akumulasi_Debit: Math.round(a.debit || 0),
                    Akumulasi_Kredit: Math.round(a.credit || 0),
                    Saldo_Akhir: Math.round(a.balance),
                    Jumlah_Jurnal: a.txCount || 0,
                    Sumber_Data_dan_Rumus: describeAccountSource(a, "CUMULATIVE"),
                })),
                {
                    Kategori: "Ekuitas",
                    Kode: "LABA",
                    Akun: `Laba Berjalan (Akumulasi s.d. ${periodLabel})`,
                    Akumulasi_Debit: "",
                    Akumulasi_Kredit: "",
                    Saldo_Akhir: Math.round(cumulativeNetIncome),
                    Jumlah_Jurnal: "",
                    Sumber_Data_dan_Rumus: `Akumulasi (Total Pendapatan - Total Beban) seluruh jurnal s.d. akhir ${periodLabel}`,
                },
                {
                    Kategori: "TOTAL EKUITAS",
                    Kode: "-",
                    Akun: "",
                    Akumulasi_Debit: "",
                    Akumulasi_Kredit: "",
                    Saldo_Akhir: Math.round(totalEquity),
                    Jumlah_Jurnal: "",
                    Sumber_Data_dan_Rumus: "Rumus: Total Modal & Laba Ditahan + Laba Berjalan Akumulasi",
                },
                {
                    Kategori: "TOTAL KEWAJIBAN & EKUITAS",
                    Kode: "=",
                    Akun: "",
                    Akumulasi_Debit: "",
                    Akumulasi_Kredit: "",
                    Saldo_Akhir: Math.round(totalLiability + totalEquity),
                    Jumlah_Jurnal: "",
                    Sumber_Data_dan_Rumus: "Rumus: Total Kewajiban + Total Ekuitas (harus sama dengan Total Aset)",
                },
                {
                    Kategori: "SELISIH NERACA",
                    Kode: isBalanced ? "OK" : "CEK",
                    Akun: isBalanced ? "BALANCE (SEIMBANG 100%)" : "TIDAK BALANCE",
                    Akumulasi_Debit: "",
                    Akumulasi_Kredit: "",
                    Saldo_Akhir: Math.round(balanceDiff),
                    Jumlah_Jurnal: "",
                    Sumber_Data_dan_Rumus: "Rumus: Total Aset - (Total Kewajiban + Total Ekuitas)",
                },
            ];

            const periodMutationRows = journalEntries.map((j) => ({
                Tanggal: format(new Date(j.date), "dd/MM/yyyy HH:mm"),
                Kode_Akun: j.account?.code || "",
                Nama_Akun: j.account?.name || "",
                Tipe_Akun: j.account?.type || "",
                Debit: j.type === "DEBIT" ? Math.round(Number(j.amount || 0)) : 0,
                Kredit: j.type === "CREDIT" ? Math.round(Number(j.amount || 0)) : 0,
                Deskripsi_Dokumen: j.description || "",
                Sumber_Modul: detectJournalSource(j.description),
            }));

            const notesRows = [
                { Keterangan: "Perusahaan", Penjelasan: "PT. Kola Borasi Indonesia" },
                { Keterangan: "Jenis Laporan", Penjelasan: `Neraca Keuangan (Posisi Akumulatif s.d. akhir ${periodLabel})` },
                { Keterangan: "Prinsip Neraca", Penjelasan: "Berbeda dengan Laba Rugi (1 periode), Neraca menghitung akumulasi seluruh jurnal dari awal berdiri hingga akhir periode terpilih." },
                { Keterangan: "Persamaan Akuntansi", Penjelasan: "Total Aset = Total Kewajiban + Total Ekuitas + Laba Berjalan Akumulasi." },
                { Keterangan: "Status Keseimbangan", Penjelasan: isBalanced ? "BALANCE (Selisih = Rp 0)" : `Selisih Rp ${Math.round(balanceDiff).toLocaleString("id-ID")}` },
            ];

            exportMultiSheetToExcel(
                [
                    { name: "Ringkasan_Neraca", data: summaryRows },
                    { name: "Mutasi_Jurnal_Periode", data: periodMutationRows.length > 0 ? periodMutationRows : [{ Info: "Tidak ada mutasi jurnal pada periode ini." }] },
                    { name: "Penjelasan_Sumber", data: notesRows },
                ],
                `Neraca_${periodSlug}`
            );
        } else if (activeTab === "LEDGER") {
            let runningBal = openingBalance;
            const isDebitIncrease = selectedAccount?.type === "ASSET" || selectedAccount?.type === "EXPENSE";
            const ledgerRows = [
                {
                    Tanggal: `Saldo Awal (< ${periodLabel})`,
                    Kode_Akun: selectedAccount?.code || "",
                    Nama_Akun: selectedAccount?.name || "",
                    Deskripsi: `Akumulasi ${openingCount} baris jurnal sebelum ${periodLabel}`,
                    Debit: 0,
                    Kredit: 0,
                    Saldo_Berjalan: Math.round(openingBalance),
                    Sumber_Modul: "Akumulasi Jurnal Periode Sebelumnya (JournalEntry)",
                },
                ...ledgerJournals.map((j) => {
                    const amt = Number(j.amount);
                    if (j.type === "DEBIT") runningBal += isDebitIncrease ? amt : -amt;
                    else runningBal += isDebitIncrease ? -amt : amt;

                    return {
                        Tanggal: format(new Date(j.date), "dd/MM/yyyy HH:mm"),
                        Kode_Akun: selectedAccount?.code || "",
                        Nama_Akun: selectedAccount?.name || "",
                        Deskripsi: j.description || "",
                        Debit: j.type === "DEBIT" ? Math.round(amt) : 0,
                        Kredit: j.type === "CREDIT" ? Math.round(amt) : 0,
                        Saldo_Berjalan: Math.round(runningBal),
                        Sumber_Modul: detectJournalSource(j.description),
                    };
                }),
                {
                    Tanggal: `Saldo Akhir (${periodLabel})`,
                    Kode_Akun: selectedAccount?.code || "",
                    Nama_Akun: selectedAccount?.name || "",
                    Deskripsi: `Saldo Awal + ${ledgerJournals.length} mutasi pada ${periodLabel}`,
                    Debit: Math.round(ledgerJournals.filter((j) => j.type === "DEBIT").reduce((s, j) => s + Number(j.amount || 0), 0)),
                    Kredit: Math.round(ledgerJournals.filter((j) => j.type === "CREDIT").reduce((s, j) => s + Number(j.amount || 0), 0)),
                    Saldo_Berjalan: Math.round(runningBal),
                    Sumber_Modul: isDebitIncrease ? "Rumus: Saldo Awal + Total Debit - Total Kredit" : "Rumus: Saldo Awal + Total Kredit - Total Debit",
                },
            ];

            exportMultiSheetToExcel(
                [
                    { name: "Buku_Besar", data: ledgerRows },
                    {
                        name: "Penjelasan_Sumber",
                        data: [
                            { Keterangan: "Akun COA", Penjelasan: `${selectedAccount?.code || ""} - ${selectedAccount?.name || ""} (${selectedAccount?.type || ""})` },
                            { Keterangan: "Periode", Penjelasan: periodLabel },
                            { Keterangan: "Saldo Awal", Penjelasan: `Dihitung otomatis dari ${openingCount} baris jurnal sebelum ${periodLabel}` },
                            { Keterangan: "Aturan Saldo Normal", Penjelasan: isDebitIncrease ? "Akun Aset/Beban bertambah di DEBIT dan berkurang di KREDIT." : "Akun Kewajiban/Ekuitas/Pendapatan bertambah di KREDIT dan berkurang di DEBIT." },
                        ],
                    },
                ],
                `Buku_Besar_${selectedAccount?.code || "Akun"}_${periodSlug}`
            );
        } else {
            const journalRows = [
                ...journalEntries.map((j) => ({
                    Tanggal: format(new Date(j.date), "dd/MM/yyyy HH:mm"),
                    Kode_Akun: j.account?.code || "",
                    Nama_Akun: j.account?.name || "",
                    Tipe_Akun: j.account?.type || "",
                    Posisi: j.type,
                    Debit: j.type === "DEBIT" ? Math.round(Number(j.amount)) : 0,
                    Kredit: j.type === "CREDIT" ? Math.round(Number(j.amount)) : 0,
                    Deskripsi: j.description || "",
                    Sumber_Modul: detectJournalSource(j.description),
                })),
                {
                    Tanggal: "TOTAL",
                    Kode_Akun: "-",
                    Nama_Akun: `Total ${periodJournalCount} Baris Jurnal (${periodLabel})`,
                    Tipe_Akun: isJournalBalanced ? "BALANCE" : "SELISIH",
                    Posisi: "-",
                    Debit: Math.round(periodTotalDebit),
                    Kredit: Math.round(periodTotalCredit),
                    Deskripsi: `Selisih (Debit - Kredit): Rp ${Math.round(journalDiff).toLocaleString("id-ID")}`,
                    Sumber_Modul: "Verifikasi Double-Entry Accounting",
                },
            ];

            const byAccountMap = new Map<string, { code: string; name: string; type: string; debit: number; credit: number; count: number }>();
            for (const j of journalEntries) {
                const code = j.account?.code || "-";
                const cur = byAccountMap.get(code) || { code, name: j.account?.name || "", type: j.account?.type || "", debit: 0, credit: 0, count: 0 };
                const amt = Number(j.amount || 0);
                if (j.type === "DEBIT") cur.debit += amt;
                else cur.credit += amt;
                cur.count += 1;
                byAccountMap.set(code, cur);
            }
            const rollupRows = Array.from(byAccountMap.values())
                .sort((a, b) => a.code.localeCompare(b.code))
                .map((r) => ({
                    Kode_Akun: r.code,
                    Nama_Akun: r.name,
                    Tipe_Akun: r.type,
                    Jumlah_Baris: r.count,
                    Total_Debit: Math.round(r.debit),
                    Total_Kredit: Math.round(r.credit),
                    Mutasi_Bersih: Math.round(r.type === "ASSET" || r.type === "EXPENSE" ? r.debit - r.credit : r.credit - r.debit),
                }));

            exportMultiSheetToExcel(
                [
                    { name: "Jurnal_Umum", data: journalRows },
                    { name: "Rekap_Per_Akun", data: rollupRows.length > 0 ? rollupRows : [{ Info: "Tidak ada data." }] },
                ],
                `Jurnal_Umum_${periodSlug}`
            );
        }
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 hide-print px-1">
                <div>
                    <h1 className="text-2xl md:text-3xl font-black text-slate-900 tracking-tight uppercase">Accounting</h1>
                    <p className="text-slate-500 text-[10px] md:text-sm font-bold uppercase tracking-widest opacity-70">
                        Laporan Keuangan Lengkap • {periodLabel}
                    </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                    <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
                        <button
                            type="button"
                            onClick={() => setMode("MONTH")}
                            className={cn(
                                "px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all",
                                mode === "MONTH" ? "bg-slate-900 text-white shadow-sm" : "text-slate-500 hover:text-slate-800"
                            )}
                        >
                            Per Bulan
                        </button>
                        <button
                            type="button"
                            onClick={() => setMode("YEAR")}
                            className={cn(
                                "px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all",
                                mode === "YEAR" ? "bg-slate-900 text-white shadow-sm" : "text-slate-500 hover:text-slate-800"
                            )}
                        >
                            Tahunan
                        </button>
                    </div>

                    {mode === "MONTH" && (
                        <select
                            value={selectedMonth}
                            onChange={(e) => setSelectedMonth(Number(e.target.value))}
                            className="bg-white border border-slate-300 px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wider text-slate-700 outline-none focus:border-primary"
                        >
                            {MONTH_NAMES.map((m, i) => (
                                <option key={m} value={i + 1}>{m}</option>
                            ))}
                        </select>
                    )}

                    <select
                        value={selectedYear}
                        onChange={(e) => setSelectedYear(Number(e.target.value))}
                        className="bg-white border border-slate-300 px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wider text-slate-700 outline-none focus:border-primary"
                    >
                        {[2024, 2025, 2026, 2027].map((y) => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>

                    {isLoading && (
                        <span className="text-[10px] font-black uppercase tracking-wider text-primary animate-pulse px-2">
                            Memuat...
                        </span>
                    )}

                    <button
                        onClick={handleExport}
                        className="bg-emerald-600 text-white px-5 py-2.5 rounded-full flex items-center justify-center gap-2 hover:bg-emerald-700 shadow-lg shadow-emerald-200 transition-all active:scale-95 font-black uppercase text-[10px] tracking-widest"
                    >
                        <Download className="h-4 w-4" />
                        <span>Export Excel</span>
                    </button>
                </div>
            </div>

            <div className="bg-white rounded-2xl shadow-sm border p-1.5 flex flex-nowrap overflow-x-auto gap-2 hide-print custom-scrollbar scrollbar-hide">
                {[
                    { id: "PNL", label: "Laba Rugi", icon: BarChart3 },
                    ...(canViewBankBalances ? [{ id: "BALANCE", label: "Neraca", icon: Scale }] : []),
                    { id: "LEDGER", label: canViewBankBalances ? "Buku Besar" : "Buku Besar (Non-Kas)", icon: Calculator },
                    { id: "JOURNAL", label: canViewBankBalances ? "Jurnal Umum" : "Jurnal (Non-Kas)", icon: FileText },
                ].map((tab) => (
                    <button
                        key={tab.id}
                        onClick={() => setActiveTab(tab.id as any)}
                        className={cn(
                            "flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest transition-all shrink-0",
                            activeTab === tab.id
                                ? "bg-primary text-white shadow-md shadow-primary/20"
                                : "text-slate-500 hover:bg-slate-100 hover:text-slate-900 border border-transparent hover:border-slate-200"
                        )}
                    >
                        <tab.icon className="h-3.5 w-3.5" />
                        {tab.label}
                    </button>
                ))}
            </div>

            {activeTab === "PNL" && (
                <div className="space-y-6 animate-in fade-in duration-300">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-[1200px]">
                        <div className="erp-card p-6 relative group transition-all hover:scale-[1.02] border-emerald-100 bg-emerald-50/20">
                            <div className="relative">
                                <div className="flex items-center justify-between mb-4">
                                    <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400">Total Pendapatan ({periodLabel})</p>
                                    <div className="p-2 bg-emerald-100/50 rounded-xl text-emerald-600 border border-emerald-100">
                                        <TrendingUp className="h-4 w-4" />
                                    </div>
                                </div>
                                <h3 className="text-2xl font-black text-emerald-600 tracking-tighter">
                                    {formatCurrency(totalRevenue)}
                                </h3>
                            </div>
                        </div>

                        <div className="erp-card p-6 relative group transition-all hover:scale-[1.02] border-rose-100 bg-rose-50/20">
                            <div className="relative">
                                <div className="flex items-center justify-between mb-4">
                                    <p className="text-[10px] font-black uppercase tracking-[0.15em] text-slate-400">Total Beban ({periodLabel})</p>
                                    <div className="p-2 bg-rose-100/50 rounded-xl text-rose-600 border border-rose-100">
                                        <TrendingDown className="h-4 w-4" />
                                    </div>
                                </div>
                                <h3 className="text-2xl font-black text-rose-600 tracking-tighter">
                                    {formatCurrency(totalExpense)}
                                </h3>
                            </div>
                        </div>

                        <div className={cn(
                            "erp-card p-6 relative group transition-all hover:scale-[1.02] border-2",
                            netIncome >= 0 ? "bg-emerald-600 text-white border-emerald-400" : "bg-rose-600 text-white border-rose-400"
                        )}>
                            <div className="relative">
                                <div className="flex items-center justify-between mb-4">
                                    <p className="text-[10px] font-black uppercase tracking-[0.15em] text-white/70">Laba/Rugi Bersih</p>
                                    <div className="p-2 bg-white/20 rounded-xl text-white backdrop-blur-md">
                                        <BarChart3 className="h-4 w-4" />
                                    </div>
                                </div>
                                <h3 className="text-3xl font-black tracking-tighter">
                                    {formatCurrency(netIncome)}
                                </h3>
                                <p className="text-[9px] font-bold uppercase tracking-widest mt-2 text-white/70">{periodLabel}</p>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="bg-white rounded-2xl border shadow-sm overflow-hidden text-sm">
                            <div className="bg-emerald-50 px-6 py-4 border-b border-emerald-100 flex justify-between items-center">
                                <h3 className="font-bold text-emerald-800 uppercase tracking-widest text-xs">Pendapatan (Revenue)</h3>
                                <span className="text-[10px] font-bold text-emerald-700">{periodLabel}</span>
                            </div>
                            <div className="divide-y text-slate-600">
                                {revenueAccounts.map((a) => (
                                    <div key={a.id} className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                        <span>{a.code} - {a.name}</span>
                                        <span className="font-bold">{formatCurrency(a.balance)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="bg-white rounded-2xl border shadow-sm overflow-hidden text-sm">
                            <div className="bg-rose-50 px-6 py-4 border-b border-rose-100 flex justify-between items-center">
                                <h3 className="font-bold text-rose-800 uppercase tracking-widest text-xs">Beban &amp; Pengeluaran (Expense)</h3>
                                <span className="text-[10px] font-bold text-rose-700">{periodLabel}</span>
                            </div>
                            <div className="divide-y text-slate-600">
                                {expenseAccounts.map((a) => (
                                    <div key={a.id} className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                        <span>{a.code} - {a.name}</span>
                                        <span className="font-bold">{formatCurrency(a.balance)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === "BALANCE" && (
                <div className="space-y-6 animate-in fade-in duration-300">
                    <div className={cn(
                        "rounded-2xl border px-6 py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3",
                        isBalanced ? "bg-emerald-50 border-emerald-200 text-emerald-900" : "bg-rose-50 border-rose-200 text-rose-900"
                    )}>
                        <div className="flex items-center gap-3">
                            {isBalanced ? <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" /> : <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0" />}
                            <div>
                                <p className="font-black text-xs uppercase tracking-widest">
                                    {isBalanced ? "Neraca Balance (Seimbang 100%)" : "Peringatan: Neraca Tidak Seimbang"}
                                </p>
                                <p className="text-xs opacity-80">
                                    Posisi saldo akumulatif sampai akhir {periodLabel}
                                </p>
                            </div>
                        </div>
                        <span className="font-black text-sm">
                            Selisih: {formatCurrency(balanceDiff)}
                        </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="bg-white rounded-2xl border shadow-sm overflow-hidden text-sm flex flex-col">
                            <div className="bg-blue-50 px-6 py-4 border-b border-blue-100">
                                <h3 className="font-bold text-blue-800 uppercase tracking-widest text-xs">Aset (Assets)</h3>
                            </div>
                            <div className="divide-y text-slate-600 flex-1">
                                {assetAccounts.map((a) => (
                                    <div key={a.id} className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                        <span>{a.code} - {a.name}</span>
                                        <span className="font-bold">{formatCurrency(a.balance)}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="bg-slate-50 px-6 py-4 border-t flex justify-between font-black text-slate-800">
                                <span>TOTAL ASET</span>
                                <span>{formatCurrency(totalAsset)}</span>
                            </div>
                        </div>

                        <div className="flex flex-col gap-6">
                            <div className="bg-white rounded-2xl border shadow-sm overflow-hidden text-sm">
                                <div className="bg-amber-50 px-6 py-4 border-b border-amber-100">
                                    <h3 className="font-bold text-amber-800 uppercase tracking-widest text-xs">Kewajiban (Liabilities)</h3>
                                </div>
                                <div className="divide-y text-slate-600">
                                    {liabilityAccounts.map((a) => (
                                        <div key={a.id} className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                            <span>{a.code} - {a.name}</span>
                                            <span className="font-bold">{formatCurrency(a.balance)}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="bg-slate-50 px-6 py-3 border-t flex justify-between font-bold text-slate-700">
                                    <span>Total Kewajiban</span>
                                    <span>{formatCurrency(totalLiability)}</span>
                                </div>
                            </div>

                            <div className="bg-white rounded-2xl border shadow-sm overflow-hidden text-sm">
                                <div className="bg-purple-50 px-6 py-4 border-b border-purple-100">
                                    <h3 className="font-bold text-purple-800 uppercase tracking-widest text-xs">Ekuitas &amp; Modal (Equity)</h3>
                                </div>
                                <div className="divide-y text-slate-600">
                                    {equityAccounts.map((a) => (
                                        <div key={a.id} className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                            <span>{a.code} - {a.name}</span>
                                            <span className="font-bold">{formatCurrency(a.balance)}</span>
                                        </div>
                                    ))}
                                    <div className="flex justify-between px-6 py-3 hover:bg-slate-50">
                                        <span>Laba Berjalan (Akumulasi s.d. {periodLabel})</span>
                                        <span className="font-bold">{formatCurrency(cumulativeNetIncome)}</span>
                                    </div>
                                </div>
                                <div className="bg-slate-50 px-6 py-3 border-t flex justify-between font-bold text-slate-700">
                                    <span>Total Ekuitas</span>
                                    <span>{formatCurrency(totalEquity)}</span>
                                </div>
                            </div>

                            <div className="bg-slate-900 text-white rounded-2xl px-6 py-4 flex justify-between font-black shadow-lg">
                                <span>TOTAL KEWAJIBAN &amp; EKUITAS</span>
                                <span>{formatCurrency(totalLiability + totalEquity)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {activeTab === "LEDGER" && (
                <div className="bg-white rounded-2xl border shadow-sm animate-in fade-in duration-300">
                    <div className="p-6 border-b flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-50 rounded-t-2xl">
                        <div className="flex-1">
                            <h3 className="text-lg font-black text-slate-900">Buku Besar (Mutation Ledger)</h3>
                            <p className="text-xs text-slate-500 mt-1">
                                Periode {periodLabel} • Saldo Awal + {ledgerJournals.length} mutasi transaksi
                            </p>
                        </div>
                        <div className="flex w-full md:w-auto gap-2">
                            <select
                                value={selectedAccountId}
                                onChange={(e) => setSelectedAccountId(e.target.value)}
                                className="w-full md:w-80 bg-white border border-slate-300 px-4 py-2 rounded-lg outline-none focus:border-primary font-bold text-slate-700"
                            >
                                {accounts.map((a) => (
                                    <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                                ))}
                            </select>
                            <button
                                onClick={handleExport}
                                className="bg-slate-900 text-white px-4 py-2 rounded-lg flex items-center gap-2 hover:bg-slate-800 transition-all font-bold text-xs uppercase tracking-widest whitespace-nowrap"
                            >
                                <Download className="h-4 w-4" />
                                Export
                            </button>
                        </div>
                    </div>

                    <div className="table-responsive">
                        <table className="w-full text-sm text-left min-w-[800px] table-fixed">
                            <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px] sticky top-0 z-10">
                                <tr>
                                    <th className="px-6 py-4 w-36 md:w-44">Tanggal</th>
                                    <th className="px-6 py-4">Deskripsi</th>
                                    <th className="px-6 py-4 text-right text-emerald-600 w-36 md:w-44">Debit</th>
                                    <th className="px-6 py-4 text-right text-rose-600 w-36 md:w-44">Kredit</th>
                                    <th className="px-6 py-4 text-right w-36 md:w-44">Saldo</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y text-slate-700">
                                <tr className="bg-blue-50/60 font-bold">
                                    <td className="px-6 py-3.5 text-xs text-blue-800 whitespace-nowrap flex items-center gap-1.5">
                                        <Calendar className="h-3.5 w-3.5" /> Saldo Awal
                                    </td>
                                    <td className="px-6 py-3.5 text-xs text-blue-900">
                                        Akumulasi sebelum {periodLabel} ({selectedAccount?.code} - {selectedAccount?.name})
                                    </td>
                                    <td className="px-6 py-3.5 text-right text-slate-400">-</td>
                                    <td className="px-6 py-3.5 text-right text-slate-400">-</td>
                                    <td className="px-6 py-3.5 text-right font-black text-blue-900">
                                        {formatCurrency(openingBalance)}
                                    </td>
                                </tr>
                                {(() => {
                                    let runningBalance = openingBalance;
                                    const isDebitIncrease = selectedAccount?.type === "ASSET" || selectedAccount?.type === "EXPENSE";

                                    return ledgerJournals.map((j: any) => {
                                        const amt = Number(j.amount);
                                        if (j.type === "DEBIT") runningBalance += isDebitIncrease ? amt : -amt;
                                        else runningBalance += isDebitIncrease ? -amt : amt;

                                        return (
                                            <tr key={j.id} className="hover:bg-slate-50 transition-colors">
                                                <td className="px-6 py-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                                    {isClient ? format(new Date(j.date), "dd/MM/yyyy HH:mm") : "--/--/----"}
                                                </td>
                                                <td className="px-6 py-4 font-medium truncate" title={j.description}>{j.description}</td>
                                                <td className="px-6 py-4 text-right font-black text-emerald-600">
                                                    {j.type === "DEBIT" ? formatCurrency(amt) : "-"}
                                                </td>
                                                <td className="px-6 py-4 text-right font-black text-rose-600">
                                                    {j.type === "CREDIT" ? formatCurrency(amt) : "-"}
                                                </td>
                                                <td className="px-6 py-4 text-right font-black text-slate-900 bg-slate-50/50">
                                                    {formatCurrency(runningBalance)}
                                                </td>
                                            </tr>
                                        );
                                    });
                                })()}
                                {ledgerJournals.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className="px-6 py-10 text-center text-muted-foreground font-medium">
                                            Tidak ada mutasi transaksi pada {periodLabel} untuk akun ini.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {activeTab === "JOURNAL" && (
                <div className="bg-white rounded-2xl border shadow-sm animate-in fade-in duration-300">
                    <div className="p-6 border-b flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 bg-slate-50 rounded-t-2xl">
                        <div className="flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-lg font-black text-slate-900">Jurnal Umum ({periodLabel})</h3>
                                <span className={cn(
                                    "text-[10px] font-black uppercase px-2.5 py-1 rounded-full",
                                    isJournalBalanced ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                                )}>
                                    {isJournalBalanced ? "DEBIT = KREDIT ✓" : `SELISIH ${formatCurrency(journalDiff)}`}
                                </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-1">
                                {periodJournalCount.toLocaleString("id-ID")} baris jurnal • Total Debit: <strong className="text-emerald-700">{formatCurrency(periodTotalDebit)}</strong> • Total Kredit: <strong className="text-rose-700">{formatCurrency(periodTotalCredit)}</strong>
                            </p>
                        </div>
                        <div className="relative w-full lg:w-80">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                            <input
                                value={journalSearch}
                                onChange={(e) => setJournalSearch(e.target.value)}
                                placeholder="Cari deskripsi / kode / nama akun..."
                                className="w-full pl-10 pr-4 py-2 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                            />
                        </div>
                    </div>

                    <div className="table-responsive h-[600px] overflow-y-auto relative">
                        <table className="w-full text-sm text-left relative table-fixed min-w-[1000px]">
                            <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider text-[10px] sticky top-0 z-10 shadow-sm border-b">
                                <tr>
                                    <th className="px-6 py-4 w-44">Tanggal &amp; Waktu</th>
                                    <th className="px-6 py-4 w-72">Akun (COA)</th>
                                    <th className="px-6 py-4">Deskripsi</th>
                                    <th className="px-6 py-4 text-right w-44">Debit</th>
                                    <th className="px-6 py-4 text-right w-44">Kredit</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y text-slate-700">
                                {journalEntries.map((j) => (
                                    <tr key={j.id} className="hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap align-top pt-4">
                                            {isClient ? format(new Date(j.date), "dd/MM/yyyy HH:mm:ss") : "--/--/---- --:--:--"}
                                        </td>
                                        <td className="px-6 py-3">
                                            <span className={cn(
                                                "font-bold text-xs uppercase px-2 py-1 rounded inline-block truncate max-w-full",
                                                j.type === "DEBIT" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700 ml-6"
                                            )} title={`${j.account?.code} - ${j.account?.name}`}>
                                                {j.account?.code} - {j.account?.name}
                                            </span>
                                        </td>
                                        <td className="px-6 py-3 font-medium text-xs align-top pt-4 truncate" title={j.description}>{j.description}</td>
                                        <td className="px-6 py-3 text-right font-black text-emerald-600 align-top pt-4">
                                            {j.type === "DEBIT" ? formatCurrency(Number(j.amount)) : ""}
                                        </td>
                                        <td className="px-6 py-3 text-right font-black text-rose-600 align-top pt-4">
                                            {j.type === "CREDIT" ? formatCurrency(Number(j.amount)) : ""}
                                        </td>
                                    </tr>
                                ))}
                                {journalEntries.length === 0 && (
                                    <tr>
                                        <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground font-medium">
                                            Tidak ada jurnal yang cocok pada {periodLabel}.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
