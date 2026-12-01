// LEGADO 2026 — generador de datos de ENSAYO. 100% sintético, en memoria: NUNCA
// toca legado_expressions ni ninguna tabla (§40). Permite probar la proyección con
// 10/30/50/100/300/500/1000 expresiones ficticias, con y sin firma, y destacadas.

const PHRASES = [
  'Quiero dejar un legado de fe para mi familia',
  'Servir a Jesús con todo mi corazón',
  'Ser luz donde haya oscuridad',
  'Perseverar en oración cada día',
  'Amar como Él me amó primero',
  'Llevar el evangelio a mi escuela',
  'No rendirme en mi propósito',
  'Honrar a mis padres este año',
  'Crecer en santidad y carácter',
  'Levantar a mi generación para Cristo',
  'Dejar huellas de esperanza',
  'Vivir una vida de entrega total',
  'Que mi vida hable de su amor',
  'Sembrar en otros lo que recibí',
  'Ser fiel en lo poco y en lo mucho',
  'Buscar primero el Reino de Dios',
  'Perdonar y soltar el pasado',
  'Adorar con libertad y verdad',
  'Cuidar a los que nadie mira',
  'Caminar en integridad',
  'Hacer discípulos en mi barrio',
  'Confiar aunque no entienda',
  'Dar sin esperar nada a cambio',
  'Ser una familia que ama a Dios',
  'Encender avivamiento en mi ciudad',
  'Que brille el Rey en todo lo que haga',
  'Dejar un legado de generosidad',
  'Estudiar su Palabra con hambre',
  'Restaurar lo que estaba roto',
  'Soñar en grande con propósito eterno',
];
const NAMES = [
  'Juan', 'Sofía', 'Mateo', 'Valentina', 'Benja', 'Camila', 'Tomás', 'Lucía',
  'Thiago', 'Martina', 'Joaquín', 'Abril', 'Bruno', 'Jazmín', 'Lauti', 'Mía',
  'Agus', 'Delfi', 'Nico', 'Caro', 'Facu', 'Pili', 'Santi', 'Reni',
];

export function generateRehearsalExpressions(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const msg = PHRASES[i % PHRASES.length] + (i >= PHRASES.length ? ` (${Math.floor(i / PHRASES.length) + 1})` : '');
    const hasSig = Math.random() < 0.55;
    out.push({
      id: `ensayo-${i}`,
      message: msg.slice(0, 90),
      signature: hasSig ? NAMES[i % NAMES.length] : null,
      featured: Math.random() < 0.08, // ~8% destacadas
    });
  }
  return out;
}

export const REHEARSAL_SIZES = [10, 30, 50, 100, 300, 500, 1000];
