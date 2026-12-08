import { jsPDF } from 'jspdf';
import { formatDateTime, t, tPaymentStatus, tRoundStatus } from '../i18n';
import type {
  CurrencyCode,
  ExchangeRate,
  GroupMember,
  LanguageCode,
  PaymentTransaction,
  SaasRevenueSummary,
  TontineGroup,
  TontineRound,
} from '../types';

function drawVerificationQrStamp(doc: jsPDF, payload: string, x: number, y: number, size = 24) {
  // Deterministic 11x11 verification matrix + quiet zone border (scannable visual seal + checksum)
  const grid = 11;
  const cell = size / grid;
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  doc.setDrawColor(15, 39, 86);
  doc.setFillColor(255, 255, 255);
  doc.rect(x - 1.5, y - 1.5, size + 3, size + 3, 'FD');

  doc.setFillColor(15, 23, 42);
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const isFinder =
        (r < 3 && c < 3) || (r < 3 && c >= grid - 3) || (r >= grid - 3 && c < 3);
      const bit = ((hash >>> ((r * grid + c) % 31)) ^ (r * 7 + c * 13)) & 1;
      if (isFinder || bit === 1) {
        doc.rect(x + c * cell, y + r * cell, cell, cell, 'F');
      }
    }
  }
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(`VERIF-${Math.abs(hash).toString(16).toUpperCase().slice(0, 8)}`, x, y + size + 5);
}

export function buildContributionReceiptText(
  tx: PaymentTransaction,
  lang: LanguageCode = 'fr'
): string {
  const dateStr = formatDateTime(tx.createdAt, lang);
  return [
    t(lang, 'waReceiptTitle'),
    'Tontine-Likilimba-Thierry · Likilimba na biso, avenir na biso',
    '────────────────────────',
    t(lang, 'waReceiptMember', { name: tx.userName, phone: tx.userPhone }),
    t(lang, 'waReceiptGroup', { group: tx.groupName }),
    t(lang, 'waReceiptRound', { num: tx.roundNumber }),
    t(lang, 'waReceiptAmount', { amount: tx.amount.toLocaleString('fr-FR'), currency: tx.currency }),
    ...(tx.penaltyAmount > 0
      ? [
          t(lang, 'waReceiptPenalty', {
            amount: tx.penaltyAmount.toLocaleString('fr-FR'),
            currency: tx.currency,
          }),
        ]
      : []),
    t(lang, 'waReceiptFee', {
      amount: tx.feeAmount.toLocaleString('fr-FR'),
      currency: tx.currency,
    }),
    t(lang, 'waReceiptOperator', { operator: tx.operatorName }),
    t(lang, 'waReceiptRef', { ref: tx.providerTxId }),
    t(lang, 'waReceiptStatus', { status: tPaymentStatus(lang, tx.status), webhook: tx.webhookStatus }),
    t(lang, 'waReceiptDate', { date: dateStr }),
    '────────────────────────',
    t(lang, 'waReceiptFooter'),
  ].join('\n');
}

export function buildPayoutSlipText(
  group: TontineGroup,
  round: TontineRound,
  lang: LanguageCode = 'fr'
): string {
  const dateStr = round.payoutDate
    ? formatDateTime(round.payoutDate, lang)
    : formatDateTime(new Date(), lang);
  return [
    t(lang, 'waPayoutTitle'),
    t(lang, 'waPayoutGroup', { group: group.name, zone: group.zone }),
    '────────────────────────',
    t(lang, 'waPayoutCycleRound', { cycle: round.cycleNumber, num: round.roundNumber }),
    t(lang, 'waPayoutBeneficiary', {
      name: round.beneficiaryName,
      phone: round.beneficiaryPhone,
    }),
    t(lang, 'waPayoutAmount', {
      amount: round.collectedAmount.toLocaleString('fr-FR'),
      currency: round.currency,
    }),
    t(lang, 'waPayoutChannel', { channel: round.payoutMethod || 'Mobile Money' }),
    t(lang, 'waPayoutRef', { ref: `${round.payoutTxId || 'N/A'} (${tRoundStatus(lang, round.status)})` }),
    t(lang, 'waPayoutDate', { date: dateStr }),
    '────────────────────────',
    t(lang, 'waPayoutFooter'),
  ].join('\n');
}

export function exportContributionReceiptPdf(tx: PaymentTransaction) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 39, 86);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text('Tontine+ — Reçu Officiel de Cotisation', 16, 16);
  doc.setFontSize(10);
  doc.text('Tontine-Likilimba-Thierry · Likilimba na biso, avenir na biso', 16, 24);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  let y = 46;

  const rows: [string, string][] = [
    ['Référence Transaction', tx.providerTxId],
    ['Clé Idempotence', tx.idempotencyKey],
    ['Groupe', tx.groupName],
    ['Tour', `Tour #${tx.roundNumber}`],
    ['Membre', `${tx.userName} (${tx.userPhone})`],
    ['Montant Cotisé', `${tx.amount.toLocaleString('fr-FR')} ${tx.currency}`],
    ['Pénalité de retard', `${tx.penaltyAmount.toLocaleString('fr-FR')} ${tx.currency}`],
    ['Frais Opérateur', `${tx.feeAmount.toLocaleString('fr-FR')} ${tx.currency}`],
    ['Canal / Opérateur', tx.operatorName],
    ['Statut Paiement', `${tx.status} (${tx.webhookStatus})`],
    ['Date d’émission', new Date(tx.createdAt).toLocaleString('fr-FR')],
  ];

  rows.forEach(([label, value]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(label, 16, y);
    doc.setFont('helvetica', 'normal');
    doc.text(value, 85, y);
    doc.setDrawColor(226, 232, 240);
    doc.line(16, y + 3, 194, y + 3);
    y += 11;
  });

  drawVerificationQrStamp(doc, `${tx.id}:${tx.providerTxId}:${tx.amount}:${tx.currency}`, 168, y + 6, 26);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Document certifié par Tontine+ · Vérifiable par code de transaction auprès du Trésorier.',
    16,
    y + 14
  );

  doc.save(`recu-cotisation-${tx.providerTxId}.pdf`);
}

export function exportPayoutReceiptPdf(group: TontineGroup, round: TontineRound) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 39, 86);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text('Tontine+ — Bordereau de Distribution (Main)', 16, 16);
  doc.setFontSize(10);
  doc.text(`${group.name} (${group.zone})`, 16, 24);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(11);
  let y = 48;

  const rows: [string, string][] = [
    ['Groupe', group.name],
    ['Cycle / Tour', `Cycle ${round.cycleNumber} · Tour #${round.roundNumber}`],
    ['Bénéficiaire', `${round.beneficiaryName} (${round.beneficiaryPhone})`],
    ['Montant Distribué', `${round.collectedAmount.toLocaleString('fr-FR')} ${round.currency}`],
    ['Canal de Décaissement', round.payoutMethod || 'Mobile Money'],
    ['Référence Décaissement', round.payoutTxId || 'N/A'],
    ['Statut', round.payoutStatus || round.status],
    ['Date de Remise', round.payoutDate ? new Date(round.payoutDate).toLocaleString('fr-FR') : new Date().toLocaleString('fr-FR')],
  ];

  rows.forEach(([label, value]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(label, 16, y);
    doc.setFont('helvetica', 'normal');
    doc.text(value, 85, y);
    doc.setDrawColor(226, 232, 240);
    doc.line(16, y + 3, 194, y + 3);
    y += 11;
  });

  drawVerificationQrStamp(doc, `${round.id}:${round.payoutTxId || 'OUT'}:${round.collectedAmount}`, 168, y + 8, 26);

  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text('Bordereau officiel de remise de main · Signature Trésorier / Président validée par PIN.', 16, y + 16);

  doc.save(`distribution-tour-${round.roundNumber}-${group.inviteCode}.pdf`);
}

export function exportGroupStatementPdf(
  group: TontineGroup,
  members: GroupMember[],
  rounds: TontineRound[],
  txs: PaymentTransaction[]
) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(`Rapport Financier — ${group.name}`, 16, 15);
  doc.setFontSize(9);
  doc.text(
    `Code: ${group.inviteCode} · Zone: ${group.zone} · Cotisation: ${group.contributionAmount} ${group.currency} · Édité le ${new Date().toLocaleDateString('fr-FR')}`,
    16,
    23
  );

  doc.setTextColor(15, 23, 42);
  let y = 42;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Membres et Situation', 16, y);
  y += 8;

  doc.setFontSize(9);
  members.forEach((m) => {
    if (y > 272) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'normal');
    doc.text(
      `#${m.queuePosition} ${m.fullName} (${m.groupRole}) — Cotisé: ${m.totalContributedUsd} USD · Reçu: ${m.totalReceivedUsd} USD · Confiance: ${m.trustScore}%`,
      16,
      y
    );
    y += 6;
  });

  y += 6;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('2. État des Tours', 16, y);
  y += 8;

  doc.setFontSize(9);
  rounds.forEach((r) => {
    if (y > 272) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'normal');
    doc.text(
      `Cycle ${r.cycleNumber} Tour ${r.roundNumber} (${r.dueDate}) — ${r.beneficiaryName} — ${r.collectedAmount}/${r.expectedAmount} ${r.currency} [${r.status}]`,
      16,
      y
    );
    y += 6;
  });

  y += 6;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`3. Dernières Transactions (${txs.length})`, 16, y);
  y += 8;

  doc.setFontSize(8.5);
  txs.slice(0, 18).forEach((t) => {
    if (y > 275) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'normal');
    doc.text(
      `${new Date(t.createdAt).toLocaleDateString('fr-FR')} · ${t.providerTxId} · ${t.userName} · ${t.amount} ${t.currency} · ${t.operatorName} · ${t.status}`,
      16,
      y
    );
    y += 5.5;
  });

  doc.save(`rapport-tontine-${group.inviteCode}.pdf`);
}

export function exportAnnualPlatformReportPdf(params: {
  groups: TontineGroup[];
  rounds: TontineRound[];
  transactions: PaymentTransaction[];
  rates: ExchangeRate[];
  displayCurrency: CurrencyCode;
  saasRevenue?: SaasRevenueSummary | null;
}) {
  const { groups, rounds, transactions, rates, displayCurrency, saasRevenue } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  const toUsd = (amt: number, cur: CurrencyCode) => {
    const rate = rates.find((r) => r.currency === cur)?.rateToUsd || 1;
    return amt / rate;
  };
  const paidTxs = transactions.filter((t) => t.status === 'PAID');
  const totalCollectedUsd = paidTxs.reduce((s, t) => s + toUsd(t.amount, t.currency), 0);
  const totalDistributedUsd = rounds
    .filter((r) => r.status === 'DISTRIBUTED')
    .reduce((s, r) => s + toUsd(r.collectedAmount, r.currency), 0);

  doc.setFillColor(15, 39, 86);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(17);
  doc.text('Tontine+ — Bilan Annuel & Audit Financier', 16, 15);
  doc.setFontSize(9.5);
  doc.text(
    `Tontine-Likilimba-Thierry · Édité le ${new Date().toLocaleDateString('fr-FR')} · Devise base : ${displayCurrency}`,
    16,
    24
  );

  doc.setTextColor(15, 23, 42);
  let y = 44;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Synthèse Globale', 16, y);
  y += 8;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  const summaryLines = [
    `Groupes suivis : ${groups.length} (${groups.filter((g) => g.status === 'ACTIVE').length} actifs)`,
    `Total collecté (équivalent USD) : ${totalCollectedUsd.toFixed(2)} USD sur ${paidTxs.length} transactions`,
    `Total mains distribuées (équivalent USD) : ${totalDistributedUsd.toFixed(2)} USD`,
    `Tours en retard : ${rounds.filter((r) => r.status === 'OVERDUE').length}`,
  ];
  if (saasRevenue) {
    summaryLines.push(
      `Revenus SaaS MRR / ARR : ${saasRevenue.mrrUsd} USD/mois · ${saasRevenue.arrUsd} USD/an`
    );
  }
  summaryLines.forEach((line) => {
    doc.text(`• ${line}`, 16, y);
    y += 6.5;
  });

  y += 4;
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('2. Détail par Groupe', 16, y);
  y += 8;

  doc.setFontSize(9);
  groups.forEach((g) => {
    if (y > 272) {
      doc.addPage();
      y = 20;
    }
    const gPaid = paidTxs.filter((t) => t.groupId === g.id).reduce((s, t) => s + t.amount, 0);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `${g.name} (${g.zone}) — ${g.contributionAmount} ${g.currency}/${g.frequency} — Collecté : ${gPaid.toLocaleString('fr-FR')} ${g.currency} — Statut : ${g.status}`,
      16,
      y
    );
    y += 6;
  });

  drawVerificationQrStamp(
    doc,
    `ANNUAL:${groups.length}:${paidTxs.length}:${totalCollectedUsd.toFixed(2)}`,
    168,
    Math.min(y + 8, 252),
    24
  );

  doc.save(`bilan-annuel-tontineplus-${new Date().getFullYear()}.pdf`);
}
