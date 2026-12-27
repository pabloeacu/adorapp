import { describe, it, expect } from 'vitest';
import {
  COALESCE_RULES,
  coalesceKeyOf,
  mergeCoalesced,
} from '../../supabase/functions/send-emails/coalesce.ts';

// Fusión de avisos repetidos del worker de correo (send-emails). Caso real del
// 26-dic-2026: el mismo orden se editó 4 veces en 20 minutos y cada uno de los 25
// destinatarios recibió 4 correos casi iguales. Con la fusión reciben UNO que
// enumera todos los cambios y muestra la formación/ensamble al día.

const rule = COALESCE_RULES['orden-editado'];

const row = (created_at, variables) => ({ created_at, variables });

describe('coalesceKeyOf', () => {
  it('devuelve la clave del orden para orden-editado', () => {
    expect(coalesceKeyOf('orden-editado', { order_id: 'abc' })).toBe('abc');
  });
  it('sin clave (fila histórica) no fusiona', () => {
    expect(coalesceKeyOf('orden-editado', { nombre: 'Ana' })).toBeNull();
    expect(coalesceKeyOf('orden-editado', { order_id: '' })).toBeNull();
    expect(coalesceKeyOf('orden-editado', null)).toBeNull();
  });
  it('otras plantillas nunca se fusionan', () => {
    expect(coalesceKeyOf('formacion-cambio', { order_id: 'abc' })).toBeNull();
    expect(coalesceKeyOf('nuevo-orden', { order_id: 'abc' })).toBeNull();
  });
});

describe('mergeCoalesced', () => {
  it('toma las variables de la fila MÁS NUEVA y acumula los cambios en orden cronológico', () => {
    const rows = [
      row('2026-12-26T18:08:26Z', { nombre: 'Ana', cambios: 'Cambió el horario a 21:00.', formacion: 'F4' }),
      row('2026-12-26T17:48:43Z', { nombre: 'Ana', cambios: 'Se agregó la canción Rey.', formacion: 'F1' }),
      row('2026-12-26T18:00:13Z', { nombre: 'Ana', cambios: 'Se quitó la canción Santo.', formacion: 'F2' }),
      row('2026-12-26T18:01:48Z', { nombre: 'Ana', cambios: 'Se actualizó la formación.', formacion: 'F3' }),
    ];
    const merged = mergeCoalesced(rows, rule);
    expect(merged.formacion).toBe('F4');
    expect(merged.nombre).toBe('Ana');
    expect(merged.cambios).toBe(
      'Se agregó la canción Rey.<br>Se quitó la canción Santo.<br>Se actualizó la formación.<br>Cambió el horario a 21:00.',
    );
  });

  it('no repite un cambio idéntico y saltea cambios vacíos', () => {
    const rows = [
      row('2026-12-26T18:00:00Z', { cambios: 'Se ajustaron los tonos.' }),
      row('2026-12-26T18:02:00Z', { cambios: 'Se ajustaron los tonos.' }),
      row('2026-12-26T18:03:00Z', { cambios: '   ' }),
      row('2026-12-26T18:04:00Z', { cambios: 'Cambió la fecha a 28/12/2026.' }),
    ];
    expect(mergeCoalesced(rows, rule).cambios).toBe('Se ajustaron los tonos.<br>Cambió la fecha a 28/12/2026.');
  });

  it('con una sola fila devuelve sus variables intactas', () => {
    const only = row('2026-12-26T18:00:00Z', { nombre: 'Lu', cambios: 'Cambió la banda asignada.', url: 'https://adorapp.net.ar/ordenes' });
    expect(mergeCoalesced([only], rule)).toEqual(only.variables);
  });

  it('ordena por created_at aunque el lote llegue desordenado', () => {
    const rows = [
      row('2026-12-26T18:05:00Z', { cambios: 'C' }),
      row('2026-12-26T18:01:00Z', { cambios: 'A' }),
      row('2026-12-26T18:03:00Z', { cambios: 'B' }),
    ];
    expect(mergeCoalesced(rows, rule).cambios).toBe('A<br>B<br>C');
  });
});
