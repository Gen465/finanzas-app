'use strict';
// Parsers for the text pasted from the Finax web pages (trades list and account transactions).
// Pure functions, no I/O, no npm packages. Cash comments have IBAN-like strings masked.
//
// parseTrades(text)  -> [{date:'YYYY-MM-DD', ticker, side:'BUY'|'SELL', shares, price, amount}]
// parseCash(text)    -> {rows: [{date, kind, comment, amount}], summary: {dividend, fee, withdrawal, deposit, total} | null}
// maskIban(s)        -> s with IBAN-like tokens replaced by 'IBAN'

const DATE_RE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const SIDE_RE = /^(BUY|SELL)$/i;
const SHARES_RE = /^[-+]?\d+(\.\d+)?$/;
const TICKER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EURO_LINE_RE = /^[-+]?\s*[\d\s.,]*\d[\d\s.,]*\s*€$/;
const EURO_NUM_RE = /^[-+]?\d+(\.\d+)?$/;
const SUMMARY_MARK = /^summarized account transactions info$/i;
const CASH_KIND = { Dividends: 'dividend', Fee: 'fee', Withdrawal: 'withdrawal', Deposit: 'deposit' };
const SUMMARY_LABELS = ['Dividends', 'Fee', 'Withdrawal', 'Deposit', 'Total'];
const SUMMARY_KEY = { Dividends: 'dividend', Fee: 'fee', Withdrawal: 'withdrawal', Deposit: 'deposit', Total: 'total' };
// IBAN-like: country code, check digits, then either one unbroken run or groups of 4 (spaces optional).
const IBAN_RE_A = /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g;
const IBAN_RE_B = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g;

function normalizeLines(text) {
  return String(text || '')
    .replace(/^﻿/, '')
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(/−/g, '-').trim())
    .filter((l) => l.length > 0);
}

function isDateLine(l) {
  return DATE_RE.test(l);
}

function toIsoDate(l) {
  const m = DATE_RE.exec(l);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

// A euro amount line must end with the euro sign. Comma is the decimal mark, spaces are thousands separators.
function isEuroLine(l) {
  return EURO_LINE_RE.test(l);
}

function parseEuro(l) {
  let s = l.replace(/€/g, '').replace(/\s/g, '');
  if (s.includes(',')) {
    if ((s.match(/,/g) || []).length > 1) return NaN;
    if (s.includes('.') && s.lastIndexOf('.') > s.lastIndexOf(',')) return NaN;
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!EURO_NUM_RE.test(s)) return NaN;
  return Number(s);
}

function parseShares(l) {
  let s = l.replace(/\s/g, '');
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!SHARES_RE.test(s)) return NaN;
  return Number(s);
}

function maskIban(s) {
  return String(s)
    .replace(IBAN_RE_A, 'IBAN')
    .replace(IBAN_RE_B, 'IBAN');
}

function parseTrades(text) {
  const L = normalizeLines(text);
  const out = [];
  for (let i = 0; i < L.length; i++) {
    if (!isDateLine(L[i])) continue;
    const [tk, side, sh, pr, am] = [L[i + 1], L[i + 2], L[i + 3], L[i + 4], L[i + 5]];
    if (tk === undefined || side === undefined || sh === undefined ||
        pr === undefined || am === undefined) break;
    if (!TICKER_RE.test(tk) || !SIDE_RE.test(side)) continue;
    const shares = parseShares(sh);
    if (!Number.isFinite(shares)) continue;
    if (!isEuroLine(pr) || !isEuroLine(am)) continue;
    const price = parseEuro(pr);
    const amount = parseEuro(am);
    if (!Number.isFinite(price) || !Number.isFinite(amount)) continue;
    out.push({
      date: toIsoDate(L[i]),
      ticker: tk,
      side: side.toUpperCase(),
      shares,
      price,
      amount,
    });
    i += 5;
  }
  return out;
}

function canonicalType(t) {
  return Object.keys(CASH_KIND).find((c) => c.toLowerCase() === t.toLowerCase());
}

function parseCash(text) {
  const L = normalizeLines(text);
  const markIdx = L.findIndex((l) => SUMMARY_MARK.test(l));
  const body = markIdx >= 0 ? L.slice(0, markIdx) : L;
  const tail = markIdx >= 0 ? L.slice(markIdx) : [];

  const rows = [];
  for (let i = 0; i < body.length; i++) {
    if (!isDateLine(body[i]) || i + 1 >= body.length) continue;
    const type = canonicalType(body[i + 1]);
    if (!type) continue;
    // Comment lines (0 to 4) sit between the type and the euro amount.
    let k = -1;
    for (let j = i + 2; j < body.length && j <= i + 6; j++) {
      if (isDateLine(body[j])) break;
      if (isEuroLine(body[j])) { k = j; break; }
    }
    if (k < 0) continue;
    const amount = parseEuro(body[k]);
    if (!Number.isFinite(amount)) continue;
    const comment = maskIban(body.slice(i + 2, k).join(' '));
    rows.push({ date: toIsoDate(body[i]), kind: CASH_KIND[type], comment, amount });
    i = k;
  }

  let summary = null;
  if (markIdx >= 0) {
    summary = { dividend: null, fee: null, withdrawal: null, deposit: null, total: null };
    for (const label of SUMMARY_LABELS) {
      const idx = tail.findIndex((l, ix) => ix > 0 && l.toLowerCase() === label.toLowerCase());
      if (idx < 0) continue;
      for (let j = idx + 1; j < tail.length && j <= idx + 3; j++) {
        if (isEuroLine(tail[j])) { summary[SUMMARY_KEY[label]] = parseEuro(tail[j]); break; }
      }
    }
  }
  return { rows, summary };
}

module.exports = { parseTrades, parseCash, maskIban };
