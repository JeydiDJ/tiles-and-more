export const num = (v) => (Number.isFinite(+v) ? Math.max(0, +v) : 0),
  pct = (v) => Math.min(100, num(v)),
  round = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
export function lines(q) {
  return (q.lines || []).map((l) => {
    const gross = round(num(l.qty) * num(l.price));
    return {
      ...l,
      gross,
      net: round(gross * (1 - pct(l.discount) / 100)),
      costTotal: round(num(l.qty) * num(l.cost)),
    };
  });
}
export function totals(q) {
  const a = lines(q),
    gross = round(a.reduce((s, l) => s + l.gross, 0)),
    subtotal = round(a.reduce((s, l) => s + l.net, 0)),
    discount = round((subtotal * pct(q.discount)) / 100),
    net = round(subtotal - discount),
    tax = round((net * pct(q.tax)) / 100),
    total = round(net + tax),
    cost = round(a.reduce((s, l) => s + l.costTotal, 0)),
    profit = round(net - cost);
  return {
    gross,
    subtotal,
    lineDiscount: round(gross - subtotal),
    discount,
    net,
    tax,
    total,
    cost,
    profit,
    margin: net ? (profit / net) * 100 : 0,
  };
}
