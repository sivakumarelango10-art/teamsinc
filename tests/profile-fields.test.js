import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTRIES, joinPhone, searchCountries, splitPhone, typePhone } from '../src/utils/phone.js';
import { checkLink, parseLink, profileLink } from '../src/utils/profileFields.js';
import { compareWithProfile, parseField, parseForm, toForm } from '../src/utils/profileForm.js';

const person = (values = {}) => ({ full_name: 'Ann K', bio: '', phone: null, github: null, linkedin: null, instagram: null, background: null, ...values });

describe('Profile links', () => {
  it('accepts profile links and stores the account name', () => {
    for (const [network, link, name] of [
      ['github', 'https://github.com/ann-k', 'ann-k'], ['github', ' http://www.github.com/ann-k/ ', 'ann-k'],
      ['linkedin', 'https://in.linkedin.com/in/ann-k-123/?trk=x', 'ann-k-123'], ['instagram', 'https://www.instagram.com/ann.k?igsh=abc', 'ann.k']
    ]) assert.equal(parseLink(network, link), name, link);
    assert.equal(parseLink('github', '  '), null);
  });

  it('offers the right link for a username, a link without https and a page inside a profile', () => {
    for (const [network, input, suggestion] of [
      ['github', 'ann-k', 'https://github.com/ann-k'], ['github', 'github.com/ann-k', 'https://github.com/ann-k'],
      ['github', 'https://github.com/ann-k/repo', 'https://github.com/ann-k'], ['instagram', '@ann.k', 'https://www.instagram.com/ann.k'],
      ['linkedin', 'www.linkedin.com/in/ann-k', 'https://www.linkedin.com/in/ann-k']
    ]) {
      const result = checkLink(network, input);
      assert.equal(result.suggestion, suggestion, input);
      assert.ok(result.problem);
      assert.throws(() => parseLink(network, input), (err) => err.message.includes(suggestion));
      assert.equal(profileLink(network, parseLink(network, suggestion)), suggestion);
    }
  });

  it('refuses other sites, pages that are not a profile and scripts', () => {
    for (const [network, input] of [
      ['github', 'https://evil.com/ann'], ['github', 'javascript:alert(1)'], ['github', 'https://github.com.evil.com/ann'],
      ['github', 'https://github.com@evil.com/ann'], ['github', 'github.com'], ['github', 'https://github.com/settings'], ['github', 'https://gist.github.com/ann'],
      ['github', 'ann k'], ['github', 'https://'], ['github', 'https://github.com/%zz'], ['linkedin', 'https://www.linkedin.com/company/acme'],
      ['linkedin', 'https://github.com/ann'], ['instagram', 'https://www.instagram.com/p/Cxyz/']
    ]) {
      const { problem, suggestion } = checkLink(network, input);
      assert.ok(problem, input);
      assert.equal(suggestion, undefined, input);
    }
  });
});

describe('Phone numbers', () => {
  it('stores the international format for the chosen country', () => {
    assert.equal(joinPhone({ country: 'IN', number: '98765 43210' }), '+919876543210');
    assert.equal(joinPhone({ country: 'IN', number: '+91 98765-43210' }), '+919876543210');
    assert.equal(joinPhone({ country: 'US', number: '(213) 373-4253' }), '+12133734253');
    assert.equal(joinPhone({ country: 'GB', number: '07400 123456' }), '+447400123456');
    assert.equal(joinPhone({ country: '', number: ' ' }), null);
  });

  it('refuses numbers that do not fit the country, and says why', () => {
    assert.throws(() => joinPhone({ country: '', number: '98765 43210' }), /choose the country/);
    for (const number of ['12345', '98765 432101', 'call me', 'call 98765 43210']) assert.throws(() => joinPhone({ country: 'IN', number }), /not a valid number for India/, number);
    assert.throws(() => joinPhone({ country: 'US', number: '+91 98765 43210' }), /from India/);
    assert.throws(() => joinPhone({ country: 'US', number: '416 967 1111' }), /from Canada/);
  });

  it('shows a saved number with its country and recognises a pasted one', () => {
    for (const phone of ['+919876543210', '+12133734253', '+447400123456', '+971501234567']) assert.equal(joinPhone(splitPhone(phone)), phone);
    assert.equal(typePhone({ country: 'US', number: '' }, '+91 98765 43210').country, 'IN');
    assert.deepEqual(typePhone({ country: 'US', number: '' }, '213'), { country: 'US', number: '213' });
  });

  it('knows every country by name and dialing code', () => {
    assert.ok(COUNTRIES.length > 240 && COUNTRIES.every((c) => c.name && c.name !== c.code && c.callingCode));
    assert.equal(searchCountries('ind')[0].code, 'IN');
    assert.equal(searchCountries('+91')[0].code, 'IN');
    assert.deepEqual(searchCountries('zzz'), []);
  });
});

describe('Profile form', () => {
  it('turns a stored profile into a form and back without changing it', () => {
    const background = {
      college: 'IIT Madras', degree: 'B.Tech', specialization: null, study_year: 3, graduation_year: 2027, skills: ['React', 'SQL'],
      certifications: ['AWS, Cloud Practitioner'], experience: [{ kind: 'WORK', title: 'Developer', organization: 'Acme', period: '2025', description: '' }], projects: []
    };
    const stored = person({ phone: '+919876543210', github: 'ann-k', background });
    const { bio, phone, github, linkedin, ...rest } = parseForm(toForm(stored));
    assert.deepEqual([bio, phone, github, linkedin], ['', '+919876543210', 'ann-k', null]);
    for (const [field, value] of Object.entries(background)) assert.deepEqual(rest[field], value, field);
  });

  it('explains values that cannot be saved', () => {
    assert.throws(() => parseField('full_name', ' '), /enter your name/);
    for (const year of ['27', '1900', '3000', 'soon']) assert.throws(() => parseField('graduation_year', year), /graduation year/, year);
    assert.throws(() => parseField('projects', [{ title: ' ', description: 'x' }]), /needs a title/);
    assert.deepEqual(parseField('projects', [{ title: '', description: ' ' }]), []);
    assert.throws(() => parseField('skills', 'x'.repeat(41)), /too long/);
    assert.deepEqual(parseField('skills', 'React, react\nSQL,,'), ['React', 'SQL']);
  });

  it('separates new values from ones that would replace something, and never drops list items', () => {
    const current = toForm(person({ phone: '+919876543210', background: { college: 'Anna University', skills: ['React'], projects: [{ title: 'Old', description: '' }] } }));
    const found = {
      ...toForm(person()), full_name: 'ann k', phone: { country: 'IN', number: '9876543210' }, college: 'IIT Madras', degree: 'B.E.',
      skills: 'SQL, react', projects: [{ title: 'New', description: '' }]
    };
    const { changes, same, missing } = compareWithProfile(current, found);
    assert.deepEqual(changes.map((c) => [c.field, c.isNew]), [['college', false], ['degree', true], ['skills', false], ['projects', false]]);
    assert.equal(changes[2].value, 'React, SQL');
    assert.deepEqual(changes[3].value.map((p) => p.title), ['Old', 'New']);
    assert.deepEqual(same, ['full_name', 'phone']);
    assert.ok(missing.includes('linkedin') && missing.includes('experience'));
  });
});
