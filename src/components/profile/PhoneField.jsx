import React, { useId, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { examplePhone, findCountry, searchCountries, typePhone } from '../../utils/phone';
import { FIELD } from '../common/FormDialog';

// Windows has no flag emoji, so the flags are pictures. Only the visible ones are loaded.
const FLAGS = import.meta.glob('/node_modules/country-flag-icons/3x2/*.svg', { query: '?url&no-inline', import: 'default', eager: true });

const Flag = ({ code }) => (
  <img src={FLAGS[`/node_modules/country-flag-icons/3x2/${code}.svg`]} alt="" loading="lazy" width={21} height={14} className="h-3.5 w-[21px] shrink-0 rounded-[2px] object-cover" />
);

const CountryList = ({ selected, onSelect, onClose }) => {
  const id = useId();
  const [search, setSearch] = useState('');
  const [active, setActive] = useState(0);
  const countries = searchCountries(search);
  const move = (index) => {
    if (!countries.length) return;
    const next = (index + countries.length) % countries.length;
    setActive(next);
    document.getElementById(`${id}-${countries[next].code}`)?.scrollIntoView({ block: 'nearest' });
  };
  const handleKeyDown = (event) => {
    if (event.key === 'Tab') return;
    if (event.key === 'ArrowDown') move(active + 1);
    else if (event.key === 'ArrowUp') move(active - 1);
    else if (event.key === 'Enter' && countries[active]) onSelect(countries[active].code);
    else if (event.key === 'Escape') onClose();
    if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation(); // Escape closes the list, not the dialog around it
    }
  };

  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-neutral-700 bg-neutral-900">
      <div className="relative border-b border-neutral-800">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden="true" />
        <input
          autoFocus value={search} placeholder="Search country or code" aria-label="Search country or dialing code"
          role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={countries[active] && `${id}-${countries[active].code}`} autoComplete="off"
          onChange={(event) => { setSearch(event.target.value); setActive(0); }} onKeyDown={handleKeyDown}
          className="w-full bg-transparent py-2.5 pl-9 pr-3 text-sm text-white placeholder-neutral-500 outline-none"
        />
      </div>
      <ul id={`${id}-list`} role="listbox" aria-label="Countries" className="max-h-52 overflow-y-auto py-1">
        {countries.map((country, index) => (
          <li
            key={country.code} id={`${id}-${country.code}`} role="option" aria-selected={country.code === selected} onClick={() => onSelect(country.code)}
            className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-neutral-800 ${index === active ? 'bg-neutral-800' : ''} ${country.code === selected ? 'font-semibold text-white' : 'text-neutral-300'}`}
          >
            <Flag code={country.code} />
            <span className="min-w-0 flex-1 truncate">{country.name}</span>
            <span className="text-neutral-400">+{country.callingCode}</span>
          </li>
        ))}
        {countries.length === 0 && <li className="px-3 py-3 text-sm text-neutral-500">No country matches.</li>}
      </ul>
    </div>
  );
};

/** A phone number with its country: { country, number }. The country comes first, because it decides which numbers are valid. */
export const PhoneField = ({ value, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef(null);
  const numberRef = useRef(null);
  const country = findCountry(value.country);
  const select = (code) => {
    onChange({ ...value, country: code });
    setIsOpen(false);
    // The number becomes editable with the next render.
    setTimeout(() => numberRef.current?.focus());
  };
  const close = () => {
    setIsOpen(false);
    buttonRef.current.focus();
  };

  return (
    <div>
      <div className="flex gap-2">
        <button
          ref={buttonRef} type="button" aria-haspopup="listbox" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}
          aria-label={country ? `Country: ${country.name}, +${country.callingCode}` : 'Choose country'}
          className={`${FIELD} flex !w-auto shrink-0 items-center gap-2 focus-visible:border-white`}
        >
          {country ? <><Flag code={country.code} /> +{country.callingCode}</> : 'Choose country'}
          <ChevronDown className="h-4 w-4 text-neutral-500" aria-hidden="true" />
        </button>
        <input
          ref={numberRef} type="tel" autoComplete="tel-national" aria-label="Phone number" value={value.number} disabled={!country && !value.number}
          placeholder={country ? examplePhone(country.code) : 'Choose the country first'} onChange={(event) => onChange(typePhone(value, event.target.value))} className={`${FIELD} min-w-0`}
        />
      </div>
      {isOpen && <CountryList selected={value.country} onSelect={select} onClose={close} />}
    </div>
  );
};
