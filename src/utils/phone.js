import { getCountries, getCountryCallingCode, getExampleNumber, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/mobile/examples';

const names = new Intl.DisplayNames(['en'], { type: 'region' });

/** Every country and territory with a dialing code, by name. */
export const COUNTRIES = getCountries()
  .map((code) => ({ code, name: names.of(code), callingCode: getCountryCallingCode(code) }))
  .sort((a, b) => a.name.localeCompare(b.name));

export const findCountry = (code) => COUNTRIES.find((country) => country.code === code);
export const examplePhone = (country) => getExampleNumber(country, examples)?.formatNational() || '';

/** Finds countries by name, code or dialing code. Names that start with the text come first. */
export function searchCountries(search) {
  const text = search.trim().toLowerCase().replace(/^\+/, '');
  if (!text) return COUNTRIES;
  const startsWith = (country) => country.name.toLowerCase().startsWith(text) || country.callingCode === text;
  return COUNTRIES
    .filter((country) => country.name.toLowerCase().includes(text) || country.code.toLowerCase() === text || country.callingCode.startsWith(text))
    .sort((a, b) => startsWith(b) - startsWith(a));
}

/** +919876543210 as { country: 'IN', number: '098765 43210' } for the form. */
export function splitPhone(phone) {
  const parsed = phone && parsePhoneNumberFromString(phone);
  if (!parsed) return { country: '', number: phone || '' };
  const country = parsed.country || COUNTRIES.find((c) => c.callingCode === parsed.countryCallingCode)?.code || '';
  return { country, number: parsed.formatNational() };
}

/** What the form holds after typing. A pasted number with a dialing code also selects its country. */
export function typePhone(current, text) {
  const parsed = text.trim().startsWith('+') && parsePhoneNumberFromString(text);
  return parsed && parsed.country && parsed.isValid() ? splitPhone(parsed.number) : { ...current, number: text };
}

/** The number in E.164, such as +919876543210, or null when empty. Throws when it is not a number of that country. */
export function joinPhone({ country, number }) {
  if (!number.trim()) return null;
  const selected = findCountry(country);
  if (!selected) throw new Error('Phone: choose the country first.');
  const parsed = parsePhoneNumberFromString(number, { defaultCountry: country, extract: false });
  if (!parsed?.isValid()) {
    throw new Error(`Phone: this is not a valid number for ${selected.name}. Check the digits, for example ${examplePhone(country)}.`);
  }
  if (parsed.country && parsed.country !== country) {
    const actual = findCountry(parsed.country).name;
    throw new Error(`Phone: this is a number from ${actual}. Choose ${actual} as the country.`);
  }
  return parsed.number;
}

export const formatPhone = (phone) => parsePhoneNumberFromString(phone)?.formatInternational() || phone;
