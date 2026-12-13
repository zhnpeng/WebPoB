import { expect, it } from 'vitest';
import { toTraditionalZh } from '@webpob/i18n';
import { POE2_WORKSHOP_JEWEL_BASE_NAMES, POE2_WORKSHOP_JEWEL_NAMES, POE2_WORKSHOP_KEYSTONE_NAMES, workshopSeedInput } from './Poe2JewelWorkshopModal';

it('uses the official CN Emerald base and keeps the TW base label', () => {
  expect(POE2_WORKSHOP_JEWEL_BASE_NAMES.find(entry => entry[0] === 'Emerald')).toEqual(['Emerald', '翡翠', '翠綠']);
});

it.each([
  ['Flesh Crucible', '血肉玄炉', '血肉熔爐'],
  ['Heart of the Well', '泉井之心', '深井之心'],
])('shows the official CN label for %s and retains its TW label', (en, zh, zhTw) => {
  expect(POE2_WORKSHOP_JEWEL_NAMES.find(entry => entry[0] === en)).toEqual([en, zh, zhTw]);
});

it.each([
  ['kalguur_keystone_1', '黑镰的训练', '黑镰训练'],
  ['kalguur_keystone_2', '循证的训诫', '循环教诲'],
  ['kalguur_keystone_3', '骑士信条', '骑士信条'],
  ['abyss_keystone_1', '血肉牺牲', '血肉献祭'],
  ['abyss_keystone_2', '忠诚牺牲', '忠诚献祭'],
  ['abyss_keystone_3', '心智牺牲', '心智献祭'],
  ['abyss_keystone_4', '鲜血牺牲', '鲜血献祭'],
  ['abyss_keystone_5', '视觉牺牲', '视野献祭'],
])('shows official CN timeless keystone %s without altering TW', (id, zh, oldZh) => {
  expect(POE2_WORKSHOP_KEYSTONE_NAMES[id!]).toEqual({ zh, zhTw: toTraditionalZh(oldZh!) });
});

it('allows clearing and typing 712 without clamping intermediate input', () => {
  let value = '100';
  const input = () => workshopSeedInput(value, next => { value = next; });
  for (const text of ['', '7', '71', '712']) {
    input().onChange({ currentTarget: { value: text } });
    expect(input().value).toBe(text);
  }
  input().onBlur({ currentTarget: { value } });
  expect(value).toBe('712');
});

it.each([['', '100'], ['99', '100'], ['712.5', '712'], ['8001', '8000']])('normalizes %s only on blur', (value, expected) => {
  let next = value;
  workshopSeedInput(value, text => { next = text; }).onBlur({ currentTarget: { value } });
  expect(next).toBe(expected);
});
