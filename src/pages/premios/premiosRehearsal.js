// Modo ENSAYO de la proyección de Premios (?ensayo=1): genera un feed SINTÉTICO con
// 3 buckets por área para ensayar la coreografía del reveal sin tocar la base. NO usa
// datos reales. Incluye a propósito variedad: un bucket vacío (área "desierta"), un
// empate, alguien sin foto (medallón) y un "doble ganador" entre dos áreas.

const NOMBRES = [
  'Sofía Martínez', 'Mateo Fernández', 'Valentina Gómez', 'Thiago Romero', 'Martina Díaz',
  'Benjamín Sosa', 'Catalina Ruiz', 'Lucas Herrera', 'Emma Torres', 'Joaquín Castro',
  'Isabella Ríos', 'Bruno Vega', 'Renata Ponce', 'Tomás Aguirre', 'Julieta Núñez',
];

function pick(n, seed) { // elige n nombres de forma pseudo-estable según seed
  const arr = NOMBRES.slice();
  const out = [];
  let s = seed * 9301 + 49297;
  while (out.length < n && arr.length) {
    s = (s * 9301 + 49297) % 233280;
    out.push(arr.splice(s % arr.length, 1)[0]);
  }
  return out;
}

function bucket(names, votesArr) {
  return names.map((name, i) => ({
    memberId: 'rh-' + name.replace(/\s+/g, '-').toLowerCase(),
    name,
    avatar: null, // ensayo = siempre medallón de iniciales
    votes: votesArr[i],
  })).sort((a, b) => b.votes - a.votes);
}

export function generateRehearsalFeed(seed = 1) {
  const ado = bucket(pick(5, seed), [9, 7, 5, 3, 1]);        // ganador claro
  const mm = bucket(pick(2, seed + 3), [4, 4]);              // EMPATE en 1º
  const son = seed % 2 === 0 ? bucket([], []) : bucket(pick(3, seed + 7), [6, 2, 1]); // a veces DESIERTA
  const winners = {
    frozenAt: 'ensayo',
    adoracion: ado, multimedia: mm, sonido: son,
  };
  return {
    ok: true, phase: 'live', title: 'Premios #AdoraMultinido',
    categories: [{ id: 'rh', name: 'Consigna de ensayo', state: 'revealed', sortOrder: 1 }],
    active: {
      id: 'rh', name: 'Consigna de ensayo', subtitle: 'modo ensayo',
      state: 'revealed', revealedAt: 'ensayo',
      voters: ado.reduce((a, x) => a + x.votes, 0),
      buckets: { adoracion: ado, multimedia: mm, sonido: son },
      winners,
    },
  };
}

export const REHEARSAL_SEEDS = [1, 2, 3, 4, 5];
