import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Invoice } from '@/utils/soroban';

/**
 * Client-side PDF export for an invoice (#21). The field extraction and filename
 * are pure (and unit-tested); {@link buildInvoicePdf}/{@link downloadInvoicePdf}
 * are the thin jsPDF glue that lays out the document and embeds a QR code linking
 * back to the invoice's detail page.
 */

export interface InvoicePdfData {
  tokenSymbol: string;
  /** Human-formatted amount, e.g. "5,000.00". */
  amountFormatted: string;
  /** Human-formatted due date, e.g. "Jan 1, 2030". */
  dueDateFormatted: string;
  /** Canonical invoice URL encoded into the QR code. */
  shareUrl: string;
  /** Contract read source and latest ledger reported by the invoice simulation. */
  source?: string;
  asOfLedger?: number | null;
  /** Optional free-form notes (max 1000 chars). */
  notes?: string;
  /** Optional terms and conditions text. */
  termsAndConditions?: string;
  /** Optional Stellar address or instructions for payment. */
  paymentInstructions?: string;
}

export interface PdfField {
  label: string;
  value: string;
}

export function invoicePdfFilename(id: bigint): string {
  return `ILN-Invoice-${id.toString()}.pdf`;
}

export function invoicePdfFields(invoice: Invoice, data: InvoicePdfData): PdfField[] {
  const display = (value: string | undefined) => value?.trim() || 'Unavailable';
  const asOfLedger =
    typeof data.asOfLedger === 'number' && Number.isSafeInteger(data.asOfLedger)
      ? String(data.asOfLedger)
      : 'Unavailable';
  return [
    { label: 'Invoice ID', value: `#${invoice.id.toString()}` },
    { label: 'Submitter', value: display(invoice.freelancer) },
    { label: 'Payer', value: display(invoice.payer) },
    {
      label: 'Amount',
      value: `${display(data.amountFormatted)} ${display(data.tokenSymbol)}`,
    },
    { label: 'Token', value: display(data.tokenSymbol) },
    {
      label: 'Discount Rate',
      value: Number.isFinite(invoice.discount_rate)
        ? `${(invoice.discount_rate / 100).toFixed(2)}%`
        : 'Unavailable',
    },
    { label: 'Due Date', value: display(data.dueDateFormatted) },
    { label: 'Status', value: display(invoice.status) },
    { label: 'As of Ledger', value: asOfLedger },
    { label: 'Data Source', value: display(data.source) },
  ];
}

export async function buildInvoicePdf(invoice: Invoice, data: InvoicePdfData): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 48;
  let y = margin;

  // ── ILN branding ──
  doc.setFontSize(22);
  doc.setTextColor(20, 83, 45);
  doc.text('ILN', margin, y);
  doc.setFontSize(11);
  doc.setTextColor(90, 90, 90);
  doc.text('Invoice Liquidity Network', margin + 44, y);
  y += 28;

  doc.setDrawColor(220, 220, 220);
  doc.line(margin, y, 547, y);
  y += 28;

  // ── Fields ──
  doc.setFontSize(12);
  for (const field of invoicePdfFields(invoice, data)) {
    doc.setTextColor(120, 120, 120);
    doc.text(field.label, margin, y);
    doc.setTextColor(20, 20, 20);
    doc.text(field.value, margin + 120, y, { maxWidth: 360 });
    y += 24;
  }

  // ── QR code linking to the detail page ──
  try {
    const qr = await QRCode.toDataURL(data.shareUrl, { margin: 1, width: 160 });
    doc.addImage(qr, 'PNG', 547 - 120, margin + 8, 120, 120);
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    doc.text('Scan to view invoice', 547 - 120, margin + 142);
  } catch {
    // A failed QR render must not block the rest of the document.
  }

  // ── Custom sections ──
  const pageWidth = 547;
  const contentWidth = pageWidth - margin;

  function sectionHeader(title: string) {
    y += 16;
    doc.setDrawColor(220, 220, 220);
    doc.line(margin, y, pageWidth, y);
    y += 16;
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(20, 83, 45);
    doc.text(title, margin, y);
    y += 16;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(40, 40, 40);
  }

  function wrappedText(text: string) {
    const lines = doc.splitTextToSize(text.trim(), contentWidth);
    doc.text(lines as string[], margin, y);
    y += (lines as string[]).length * 14;
  }

  if (data.paymentInstructions) {
    sectionHeader('Payment Instructions');
    wrappedText(data.paymentInstructions);
  }

  if (data.notes) {
    sectionHeader('Notes');
    wrappedText(data.notes.slice(0, 1000));
  }

  if (data.termsAndConditions) {
    sectionHeader('Terms & Conditions');
    wrappedText(data.termsAndConditions);
  }

  return doc;
}

export async function downloadInvoicePdf(invoice: Invoice, data: InvoicePdfData): Promise<void> {
  const doc = await buildInvoicePdf(invoice, data);
  doc.save(invoicePdfFilename(invoice.id));
}
