import { describe, expect, it } from 'vitest';
import { isOptOutRequest, isOptOutTagName, OPT_OUT_TAG_NAME } from './opt-out';

describe('isOptOutRequest', () => {
  it.each([
    'STOP', 'stop.', ' Stop !! ', 'Unsubscribe', 'opt-out', 'ARRÊT', 'arrêter', 'Stop pub',
    'Désabonner', 'se désinscrire', 'Arrêtez de m’écrire', "merci de ne plus m'écrire",
    "please don't contact me", 'stop messaging me please', 'BAJA', 'cancelar suscripción',
    'parem de me enviar mensagens', '수신거부',
  ])('recognises %j', (text) => expect(isOptOutRequest(text)).toBe(true));

  it.each([
    '', null, undefined, 'stop by the shop tomorrow?', 'annuler', 'cancel my order',
    'pas intéressé par ce modèle', 'non stop delivery?', 'the bus stop',
    'I told my brother he should stop sending me the invoices for his own shop every week',
  ])('does not take %j for an opt-out', (text) => expect(isOptOutRequest(text)).toBe(false));

  it('writes a tag every outbound engine honours', () => {
    expect(isOptOutTagName(OPT_OUT_TAG_NAME)).toBe(true);
  });
});
