"use client";

import { X, Table as TableIcon } from "lucide-react";

interface ReportPreviewModalProps {
    title: string;
    data: any[];
    onClose: () => void;
    onExport: () => void;
}

export function ReportPreviewModal({ title, data, onClose, onExport }: ReportPreviewModalProps) {
    if (!data || data.length === 0) return null;

    const headers = Object.keys(data[0]);

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50">
            <div className="bg-white rounded-xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-slate-50">
                    <div className="flex items-center gap-3 pr-2">
                        <div className="h-9 w-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
                            <TableIcon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-base font-semibold text-slate-900 truncate">Preview: {title}</h3>
                            <p className="text-xs text-slate-500 truncate">Pratinjau data sebelum export Excel</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 hover:bg-white rounded-lg transition-colors text-slate-400 hover:text-slate-700 shrink-0 border border-transparent hover:border-slate-200 cursor-pointer"
                    >
                        <X className="h-4 w-4" />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-auto p-5 custom-scrollbar bg-white">
                    <div className="border border-slate-200 rounded-lg overflow-x-auto custom-scrollbar bg-white">
                        <table className="w-auto min-w-full mx-auto text-sm text-left border-collapse">
                            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 uppercase text-[11px] font-semibold tracking-wider sticky top-0 z-10">
                                <tr>
                                    {headers.map((header) => (
                                        <th key={header} className="px-4 py-3 border-r border-slate-200 last:border-0 whitespace-nowrap bg-slate-50">
                                            {header}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {data.map((row, i) => (
                                    <tr key={i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70 transition-colors">
                                        {headers.map((header) => (
                                            <td key={header} className="px-4 py-2.5 border-r border-slate-100 last:border-0 text-slate-700 text-xs whitespace-nowrap">
                                                {typeof row[header] === 'number' ? row[header].toLocaleString('id-ID') : String(row[header])}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row justify-end gap-2.5">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-9 px-4 border border-slate-200 bg-white rounded-lg font-medium text-slate-700 hover:bg-slate-50 transition-colors text-xs cursor-pointer"
                    >
                        Tutup
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            onExport();
                            onClose();
                        }}
                        className="h-9 px-4 bg-emerald-700 text-white rounded-lg font-medium text-xs hover:bg-emerald-800 transition-colors cursor-pointer"
                    >
                        Download Excel
                    </button>
                </div>
            </div>
        </div>
    );
}
