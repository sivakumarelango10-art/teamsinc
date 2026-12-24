import React, { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { skillsApi } from '../../api/skillsApi';
import { Directory } from '../../components/skills/Directory';
import { Learning } from '../../components/skills/Learning';
import { SkillProfile } from '../../components/skills/SkillProfile';
import { TeamSkills } from '../../components/skills/TeamSkills';
import { Loaded, Page, Person, Tabs } from '../../components/workspace/ui';
import { useLoaded } from '../../hooks/useLoaded';

const TABS = [['mine', 'My skills'], ['directory', 'Who can do what'], ['teams', 'What teams need'], ['learning', 'Learning']];

const Skills = () => {
  const [params, setParams] = useSearchParams();
  const personId = params.get('person');
  const wanted = params.get('tab');
  const tab = personId ? 'directory' : TABS.some(([key]) => key === wanted) ? wanted : 'mine';
  // Every step is one address, so Back leads to the last one.
  const go = (values) => setParams(Object.entries(values).filter(([, value]) => value));
  const directory = useLoaded(skillsApi.getDirectory, { tables: ['skills'], failure: 'The skills could not be loaded.' });
  const skills = directory.data?.skills || [];
  const needsProfile = tab === 'mine' || Boolean(personId);
  const loadProfile = useCallback(() => (needsProfile ? skillsApi.getProfile(personId) : Promise.resolve(null)), [needsProfile, personId]);
  const profile = useLoaded(loadProfile, { tables: needsProfile ? ['person_skills'] : [], failure: 'The skills of this person could not be loaded.' });
  const shown = profile.data && (personId ? profile.data.person.id === personId : profile.data.isMe) ? profile.data : null;
  const reload = () => Promise.all([directory.reload(), profile.reload()]);
  const teams = useLoaded(skillsApi.getTeams, { failure: 'Your rights could not be checked.' });

  return (
    <Page wide title="Skills and learning" description="What everybody can do, what your teams still need, and how to learn it.">
      <Tabs label="Skills and learning" value={tab} onChange={(key) => go({ tab: key === 'mine' ? '' : key })} tabs={TABS} />
      {needsProfile && (
        <div className="space-y-5">
          {personId && <div className="flex flex-wrap items-center gap-4"><button type="button" onClick={() => go({ tab: 'directory' })} className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" /> Everybody</button>{shown && <h2 className="text-base font-bold text-white"><Person person={shown.person} size="sm" /></h2>}</div>}
          <Loaded {...profile} isEmpty={!shown} empty={null}>{shown && <SkillProfile profile={shown} skills={skills} reload={reload} />}</Loaded>
        </div>
      )}
      {tab === 'directory' && !personId && <Loaded {...directory} isEmpty={!directory.data} empty={null}>{directory.data && <Directory key={params.get('skill')} skillId={params.get('skill')} directory={directory.data} reload={directory.reload} onOpenPerson={(person) => go({ person })} />}</Loaded>}
      {tab === 'teams' && <TeamSkills value={params.get('team')} onChange={(team) => go({ tab: 'teams', team })} skills={skills} reloadSkills={directory.reload} onOpenPath={(path) => go({ tab: 'learning', path })} />}
      {tab === 'learning' && <Learning pathId={params.get('path')} skills={skills} canShare={directory.data?.canManage || Boolean(teams.data?.some(({ type, canChange }) => type === 'department' && canChange))} onOpen={(path) => go({ tab: 'learning', path })} onRate={() => go({})} />}
    </Page>
  );
};

export default Skills;
