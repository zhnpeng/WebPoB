import { expect, it } from 'vitest';
import { workshopSeedInput } from './Poe2JewelWorkshopModal';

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
