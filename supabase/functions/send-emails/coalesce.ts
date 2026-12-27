// Fusión de avisos repetidos — lógica PURA (sin Deno, sin red) para poder testearla
// con Vitest desde `src/lib/emailCoalesce.test.js`. La usa `index.ts` (worker).
//
// Regla: dado un lote de filas de la cola que representan el MISMO aviso (misma
// plantilla, mismo destinatario, misma clave `keyVar`), devolver las variables del
// ÚNICO correo que las reemplaza: todas las variables de la fila MÁS NUEVA (estado
// al día: formación, ensamble, fecha) y el campo acumulable (`accumulateVar`, p. ej.
// `cambios`) con lo que decía cada aviso, en orden cronológico y sin repetidos.

export interface CoalesceRule { keyVar: string; accumulateVar: string; separator: string }

export interface CoalescableRow {
  created_at: string;
  variables: Record<string, unknown> | null | undefined;
}

export const COALESCE_RULES: Record<string, CoalesceRule> = {
  "orden-editado": { keyVar: "order_id", accumulateVar: "cambios", separator: "<br>" },
};

export function coalesceKeyOf(templateSlug: string, variables: Record<string, unknown> | null | undefined): string | null {
  const rule = COALESCE_RULES[templateSlug];
  if (!rule) return null;
  const key = variables?.[rule.keyVar];
  if (key === undefined || key === null || key === "") return null;
  return String(key);
}

export function mergeCoalesced(rows: CoalescableRow[], rule: CoalesceRule): Record<string, unknown> {
  const ordered = [...rows].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const newest = ordered[ordered.length - 1];
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const r of ordered) {
    const v = String(r.variables?.[rule.accumulateVar] ?? "").trim();
    if (v && !seen.has(v)) { seen.add(v); parts.push(v); }
  }
  return { ...(newest?.variables || {}), [rule.accumulateVar]: parts.join(rule.separator) };
}
