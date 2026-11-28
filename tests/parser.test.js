import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNote, splitSecret } from '../src/parser.js';

// Viernes 27/11/2026 14:00
const NOW = new Date(2026, 10, 27, 14, 0);
const CATS = [
  { name: 'General', keywords: '' },
  { name: 'Personal', keywords: 'turno,medico,dentista,banco,gym,cumple,familia' },
  { name: 'Front', keywords: 'front,frontend,css,boton,pantalla,ui,estilo,html,react,vista' },
  { name: 'Back', keywords: 'back,backend,api,endpoint,servidor,base de datos,sql,query' },
  { name: 'Claves', keywords: '' },
  { name: 'Compras', keywords: 'comprar,super,supermercado' },
];
const p = (t) => parseNote(t, CATS, NOW);

const cases = [
  ['mañana tengo que sacar un turno', { due_date: '2026-11-28', due_time: null, category: 'Personal', kind: 'evento' }],
  ['hay que cambiar el botón de login del frontend', { due_date: null, category: 'Front', kind: 'tarea' }],
  ['turno dentista el jueves a las 10:30', { due_date: '2026-12-03', due_time: '10:30', kind: 'evento' }],
  ['llamar al banco a las 3', { due_date: '2026-11-27', due_time: '15:00', category: 'Personal' }],
  ['reunión a las 16hs', { due_date: '2026-11-27', due_time: '16:00', kind: 'evento' }],
  ['mañana a la mañana ir al gym', { due_date: '2026-11-28', due_time: '09:00' }],
  ['pasado mañana 18:00 cumple de Juli', { due_date: '2026-11-29', due_time: '18:00' }],
  ['en 20 minutos sacar la ropa', { due_date: '2026-11-27', due_time: '14:20' }],
  ['en 3 días revisar el endpoint de pagos', { due_date: '2026-11-30', category: 'Back' }],
  ['vence el 15/12', { due_date: '2026-12-15' }],
  ['cumple de mamá 3 de marzo', { due_date: '2027-03-03' }],
  ['pagar luz el 10', { due_date: '2026-12-10' }],
  ['la semana que viene arrancar el curso', { due_date: '2026-11-30' }],
  ['idea: un modo oscuro #ideas', { category: 'Ideas', forced: true, kind: 'nota', due_date: null }],
  ['clave del router: Xk29ab!7', { kind: 'clave', category: 'Claves', due_date: null }],
  ['mañana cambiar la clave del wifi', { kind: 'tarea', due_date: '2026-11-28' }],
  ['@mañana 10hs comprar pan', { due_date: '2026-11-28', due_time: '10:00', category: 'Compras' }],
  ['el lunes a las 9 de la noche partido', { due_date: '2026-11-30', due_time: '21:00' }],
  ['comprar leche', { due_date: null, kind: 'tarea', category: 'Compras' }],
  ['me gustó la película de anoche', { due_date: null, kind: 'nota', category: 'General' }],
];

for (const [text, expected] of cases) {
  test(text, () => {
    const r = p(text);
    for (const [k, v] of Object.entries(expected)) assert.equal(r[k], v, `${k} en "${text}" → ${JSON.stringify(r)}`);
  });
}

test('splitSecret oculta solo el valor', () => {
  assert.deepEqual(splitSecret('clave del router: Xk29ab!7'), { before: 'clave del router: ', secret: 'Xk29ab!7' });
});
