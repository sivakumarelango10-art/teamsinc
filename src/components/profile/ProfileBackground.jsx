import React from 'react';
import { STUDY_YEARS } from '../../utils/profileForm';

const Section = ({ title, children }) => (
  <section className="mt-8">
    <h2 className="mb-3 text-base font-bold text-white">{title}</h2>
    {children}
  </section>
);

const Entries = ({ entries }) => (
  <ul className="space-y-4">
    {entries.map((entry, index) => (
      <li key={index}>
        <p className="break-words text-sm font-semibold text-white">{entry.title}{entry.organization && `, ${entry.organization}`}</p>
        {entry.period && <p className="text-xs text-neutral-400">{entry.period}</p>}
        {entry.description && <p className="mt-1 max-w-prose whitespace-pre-line break-words text-sm leading-relaxed text-neutral-300">{entry.description}</p>}
      </li>
    ))}
  </ul>
);

/** Education, skills and experience. `background` is null when it is empty or not shared with the viewer. */
export const ProfileBackground = ({ background, isOwn }) => {
  const { college, degree, specialization, study_year: year, graduation_year: graduation, skills = [], experience = [], projects = [], certifications = [] } = background || {};
  const course = [degree, specialization].filter(Boolean).join(', ');
  const dates = [year && STUDY_YEARS[year - 1], graduation && `graduation ${graduation}`].filter(Boolean).join(', ');
  const work = experience.filter((entry) => entry.kind !== 'INTERNSHIP');
  const internships = experience.filter((entry) => entry.kind === 'INTERNSHIP');
  const hasEducation = college || course || dates;

  if (!hasEducation && !skills.length && !experience.length && !projects.length && !certifications.length) {
    return isOwn && <p className="mt-8 text-sm text-neutral-500">Your education, skills and experience appear here. Upload your resume or choose Edit profile to add them.</p>;
  }
  return (
    <>
      {hasEducation && (
        <Section title="Education">
          {college && <p className="break-words text-sm font-semibold text-white">{college}</p>}
          {course && <p className="break-words text-sm text-neutral-300">{course}</p>}
          {dates && <p className="text-xs text-neutral-400 first-letter:uppercase">{dates}</p>}
        </Section>
      )}
      {skills.length > 0 && (
        <Section title="Skills">
          <ul className="flex flex-wrap gap-2">{skills.map((skill) => <li key={skill} className="rounded-lg border border-neutral-800 px-2.5 py-1 text-xs text-neutral-200">{skill}</li>)}</ul>
        </Section>
      )}
      {work.length > 0 && <Section title="Work experience"><Entries entries={work} /></Section>}
      {internships.length > 0 && <Section title="Internships"><Entries entries={internships} /></Section>}
      {projects.length > 0 && <Section title="Projects"><Entries entries={projects} /></Section>}
      {certifications.length > 0 && (
        <Section title="Certifications">
          <ul className="space-y-1.5">{certifications.map((name) => <li key={name} className="break-words text-sm text-neutral-300">{name}</li>)}</ul>
        </Section>
      )}
    </>
  );
};
