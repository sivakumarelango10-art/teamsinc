-- The invented content of the demo workspace. Every day counts from today, so nothing looks old.
-- Every person, client and event here is made up, and addresses at example.com belong to nobody.

DO $$
BEGIN
  IF to_regclass('private.demo') IS NULL THEN RAISE EXCEPTION 'This database is not a demo.'; END IF;
END $$;

/* The same name always gives the same id, so links into the demo survive a reset. */
CREATE OR REPLACE FUNCTION private.demo_id(p_name TEXT)
RETURNS UUID
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp
AS $$ SELECT md5('teamsinc demo ' || p_name)::uuid $$;

/* A working day: 0 is today or the next one, 3 the third after it, -2 the second before today. */
CREATE OR REPLACE FUNCTION private.demo_day(p_offset INTEGER)
RETURNS DATE
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, pg_temp
AS $$
  WITH today AS (SELECT (now() AT TIME ZONE timezone)::date AS day FROM public.workspace_settings)
  SELECT d::date FROM today, generate_series(1, abs(p_offset) * 2 + 7) n
  CROSS JOIN LATERAL (SELECT CASE WHEN p_offset < 0 THEN today.day - n ELSE today.day + n - 1 END AS d) x
  WHERE extract(isodow FROM d) < 6
  ORDER BY n OFFSET CASE WHEN p_offset < 0 THEN -p_offset - 1 ELSE p_offset END LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.demo_time(p_offset INTEGER, p_time TIME)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE STRICT SET search_path = pg_catalog, pg_temp
AS $$ SELECT (private.demo_day(p_offset) + p_time) AT TIME ZONE timezone FROM public.workspace_settings $$;

CREATE OR REPLACE FUNCTION private.fill_demo()
RETURNS VOID
LANGUAGE plpgsql SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_monday DATE := date_trunc('week', demo_day(-1))::date;
BEGIN
  -- People -------------------------------------------------------------------
  INSERT INTO profiles (id, full_name, email, role, created_at)
  SELECT demo_id(key), name, key || '@example.com', role, now() - interval '200 days'
  FROM (VALUES
    ('founder', 'Asha Raman', 'FOUNDER'), ('daniel', 'Daniel Okoye', 'MEMBER'), ('mira', 'Mira Lindqvist', 'MEMBER'),
    ('tomas', 'Tomas Novak', 'ADMIN'), ('helen', 'Helen Brooks', 'FOUNDING_ADVISOR'), ('kenji', 'Kenji Mori', 'MEMBER'),
    ('lucia', 'Lucia Ferreira', 'MEMBER'), ('samir', 'Samir Haddad', 'MEMBER'), ('grace', 'Grace Mwangi', 'MEMBER'),
    ('ivan', 'Ivan Petrov', 'MEMBER'), ('noor', 'Noor Aziz', 'MEMBER')
  ) p (key, name, role);

  INSERT INTO profile_details (profile_id, bio, phone_visibility, skills)
  SELECT demo_id(key), bio, 'LEADERSHIP', skills
  FROM (VALUES
    ('founder', 'Started the workspace and still answers most questions before lunch.', ARRAY['Planning', 'Hiring']),
    ('daniel', 'Builds the web app. Likes small pull requests and strong tea.', ARRAY['JavaScript', 'React', 'SQL']),
    ('mira', 'Designs screens that explain themselves. Paper first, pixels later.', ARRAY['Interface design', 'User research']),
    ('kenji', 'Looks after the development team and the release calendar.', ARRAY['Node.js', 'Databases']),
    ('lucia', 'Tells people what we make, in words they would use themselves.', ARRAY['Writing', 'Campaigns']),
    ('samir', 'Finds the problem before the customer does.', ARRAY['Testing', 'Accessibility'])
  ) d (key, bio, skills)
  ON CONFLICT (profile_id) DO UPDATE SET bio = EXCLUDED.bio, phone_visibility = EXCLUDED.phone_visibility, skills = EXCLUDED.skills;

  INSERT INTO department_members (department_id, user_id)
  SELECT d.id, demo_id(m.person)
  FROM (VALUES
    ('Development', 'kenji'), ('Development', 'daniel'), ('Development', 'ivan'), ('Designing', 'mira'), ('Designing', 'noor'),
    ('Marketing', 'lucia'), ('Content', 'grace'), ('Testing', 'samir'), ('Management', 'founder'), ('Management', 'tomas')
  ) m (department, person) JOIN departments d ON d.name = m.department;
  UPDATE departments d SET manager_id = demo_id(m.person)
  FROM (VALUES ('Development', 'kenji'), ('Designing', 'noor'), ('Marketing', 'lucia'), ('Management', 'founder')) m (department, person) WHERE d.name = m.department;

  -- Projects -----------------------------------------------------------------
  INSERT INTO projects (id, name, description, status, priority, start_date, due_date, owner_id, created_at)
  SELECT demo_id(key), name, text, status, priority, demo_day(starts), demo_day(due), demo_id(owner), demo_time(starts, '09:00')
  FROM (VALUES
    ('website', 'New website', 'Replace the old site with one that loads fast, reads well on a phone and lets visitors book a call.', 'ACTIVE', 'HIGH', -30, 15, 'kenji'),
    ('workshop', 'Spring workshop', 'A one-day workshop for sixty people: programme, venue, speakers and registration.', 'PLANNING', 'MEDIUM', -8, 45, 'lucia'),
    ('handbook', 'Team handbook', 'One place that answers how we work, from the first day to the last.', 'COMPLETED', 'LOW', -70, -12, 'grace')
  ) p (key, name, text, status, priority, starts, due, owner);

  INSERT INTO project_members (project_id, user_id, member_role)
  SELECT demo_id(project), demo_id(person), role
  FROM (VALUES
    ('website', 'kenji', 'MANAGER'), ('website', 'daniel', 'CONTRIBUTOR'), ('website', 'mira', 'CONTRIBUTOR'), ('website', 'samir', 'CONTRIBUTOR'), ('website', 'grace', 'CONTRIBUTOR'),
    ('workshop', 'lucia', 'MANAGER'), ('workshop', 'mira', 'CONTRIBUTOR'), ('workshop', 'noor', 'CONTRIBUTOR'), ('workshop', 'grace', 'CONTRIBUTOR'),
    ('handbook', 'grace', 'MANAGER'), ('handbook', 'daniel', 'CONTRIBUTOR')
  ) m (project, person, role)
  ON CONFLICT (project_id, user_id) DO NOTHING;
  INSERT INTO project_departments (project_id, department_id)
  SELECT demo_id(p.project), d.id
  FROM (VALUES ('website', 'Development'), ('website', 'Designing'), ('workshop', 'Marketing'), ('handbook', 'Content')) p (project, department) JOIN departments d ON d.name = p.department;

  INSERT INTO project_milestones (id, project_id, title, status, due_date, sort_order, created_by)
  SELECT demo_id('milestone ' || title), demo_id(project), title, status, demo_day(due), position, demo_id(author)
  FROM (VALUES
    ('website', 'Page structure agreed', 'COMPLETED', -20, 1, 'kenji'), ('website', 'Design of all pages', 'COMPLETED', -6, 2, 'kenji'),
    ('website', 'First version for testers', 'IN_PROGRESS', 4, 3, 'kenji'), ('website', 'Launch', 'PENDING', 15, 4, 'kenji'),
    ('workshop', 'Venue booked', 'IN_PROGRESS', 6, 1, 'lucia'), ('workshop', 'Registration open', 'PENDING', 18, 2, 'lucia'),
    ('handbook', 'Handbook published', 'COMPLETED', -12, 1, 'grace')
  ) m (project, title, status, due, position, author);

  INSERT INTO project_posts (id, project_id, author_id, kind, title, body, created_at)
  SELECT demo_id('post ' || title), demo_id(project), demo_id(author), kind, title, body, demo_time(day, '15:00')
  FROM (VALUES
    ('website', 'mira', 'MILESTONE', 'All pages are designed', 'Seven pages, each for phone and desktop. The contact page is the shortest one we ever made.', -6),
    ('website', 'daniel', 'FEATURE', 'Visitors can book a call', 'Pick a day, pick a time, done. Three fields instead of eleven.', -2),
    ('handbook', 'grace', 'ANNOUNCEMENT', 'The handbook is live', 'Read the chapter about your first week, even if it was years ago, and tell me what is wrong.', -12)
  ) p (project, author, kind, title, body, day);

  -- Tasks --------------------------------------------------------------------
  INSERT INTO tasks (id, title, description, status, progress_percentage, priority, deadline, assigned_to, assigned_by, department_id, project_id, estimated_hours, created_at, updated_at)
  SELECT demo_id('task ' || t.title), t.title, t.text, t.status, t.progress, t.priority, demo_day(t.due), demo_id(t.person), demo_id(t.author), d.id, demo_id(t.project), t.hours,
    demo_time(LEAST(t.due, 0) - 9, '10:00'), demo_time(-1, '16:00')
  FROM (VALUES
    ('Build the booking form', 'Day, time and e-mail address. Show the time zone of the visitor.', 'IN_PROGRESS', 60, 'HIGH', 2, 'daniel', 'kenji', 'Development', 'website', 14),
    ('Fix the menu on small screens', 'Below 360 pixels the last entry is cut off.', 'TODO', 0, 'MEDIUM', 3, 'daniel', 'kenji', 'Development', 'website', 3),
    ('Move the old articles', 'Forty-two articles. Keep the addresses, so that links from other sites still work.', 'IN_PROGRESS', 35, 'MEDIUM', 6, 'ivan', 'kenji', 'Development', 'website', 20),
    ('Set up the test site', '', 'COMPLETED', 100, 'HIGH', -7, 'kenji', 'founder', 'Development', 'website', 6),
    ('Draw the icons for the services', 'Six icons, one line width.', 'UNDER_REVIEW', 90, 'MEDIUM', 1, 'mira', 'noor', 'Designing', 'website', 8),
    ('Check colours for contrast', 'Text on every background, also for the dark pages.', 'IN_PROGRESS', 40, 'HIGH', 0, 'mira', 'noor', 'Designing', 'website', 4),
    ('Design the workshop poster', 'Print size A2 and a square version for social media.', 'TODO', 0, 'LOW', 12, 'mira', 'lucia', 'Designing', 'workshop', 10),
    ('Write the text for the start page', 'At most eighty words above the first picture.', 'COMPLETED', 100, 'HIGH', -3, 'grace', 'lucia', 'Content', 'website', 5),
    ('Test the booking form with a screen reader', 'Waits for the finished form.', 'BLOCKED', 0, 'HIGH', 4, 'samir', 'kenji', 'Testing', 'website', 5),
    ('Compare three venues', 'Price, seats, access without stairs, distance to the station.', 'IN_PROGRESS', 50, 'HIGH', 1, 'lucia', 'founder', 'Marketing', 'workshop', 6),
    ('Invite the speakers', 'Four are on the list. Ask by phone first.', 'TODO', 0, 'MEDIUM', 8, 'lucia', 'founder', 'Marketing', 'workshop', 4),
    ('Order name badges', 'The printer needs the final number of guests.', 'ON_HOLD', 10, 'LOW', 20, 'noor', 'lucia', 'Designing', 'workshop', 2),
    ('Print a brochure', 'Dropped, because visitors asked for a page they can share.', 'CANCELLED', 20, 'LOW', -5, 'lucia', 'founder', 'Marketing', NULL, 6),
    ('Renew the certificate of the mail server', 'It ends this month.', 'TODO', 0, 'URGENT', -1, 'ivan', 'tomas', 'Development', NULL, 1),
    ('Prepare the monthly report', 'Hours, spending and what we learned.', 'TODO', 0, 'MEDIUM', 5, 'tomas', 'founder', 'Management', NULL, 3),
    ('Collect questions for the handbook', '', 'COMPLETED', 100, 'LOW', -14, 'daniel', 'grace', 'Content', 'handbook', 3)
  ) t (title, text, status, progress, priority, due, person, author, department, project, hours) JOIN departments d ON d.name = t.department;

  INSERT INTO task_progress_reports (task_id, reporter_id, status, progress_percentage, summary, work_completed, next_steps, created_at)
  VALUES (demo_id('task Build the booking form'), demo_id('daniel'), 'IN_PROGRESS', 60, 'Choosing a day and a time works.', 'Calendar, free times, time zones', 'Confirmation by e-mail and the error messages', demo_time(-1, '16:00'));

  INSERT INTO daily_plans (id, plan_date, created_by) VALUES (demo_id('plan'), demo_day(0), demo_id('tomas'));
  INSERT INTO daily_assignments (plan_id, user_id, department_id)
  SELECT demo_id('plan'), user_id, department_id FROM department_members WHERE user_id <> demo_id('ivan');

  -- Chats: the project chats already exist, created with the projects ----------
  UPDATE chat_groups g SET created_at = p.created_at, updated_at = p.created_at, last_message_at = p.created_at FROM projects p WHERE p.id = g.project_id;
  INSERT INTO chat_groups (id, name, description, created_by, created_at, last_message_at) VALUES (demo_id('lunch'), 'Lunch crew', 'Where do we eat today?', demo_id('mira'), demo_time(-40, '12:00'), demo_time(-40, '12:00'));
  INSERT INTO chat_group_members (group_id, user_id, role, added_by)
  SELECT demo_id('lunch'), demo_id(person), role, demo_id('mira')
  FROM (VALUES ('mira', 'OWNER'), ('daniel', 'ADMIN'), ('founder', 'MEMBER'), ('grace', 'MEMBER'), ('samir', 'MEMBER')) m (person, role);

  INSERT INTO messages (id, sender_id, sender_name, sender_email, sender_role, content, channel, group_id, created_at)
  SELECT demo_id('message ' || m.text), p.id, p.full_name, p.email, p.role, m.text, CASE WHEN m.place IN ('general', 'leadership') THEN m.place ELSE 'group' END,
    CASE WHEN m.place = 'lunch' THEN demo_id('lunch') ELSE (SELECT g.id FROM chat_groups g WHERE g.project_id = demo_id(m.place)) END, demo_time(m.day, m.at)
  FROM (VALUES
    ('general', 'founder', 'Good morning, everybody. The website goes to our testers this week. Thank you for the long list of small fixes.', -2, TIME '09:05'),
    ('general', 'grace', 'The handbook has a new chapter about working from home. Two minutes to read.', -2, '11:20'),
    ('general', 'samir', 'The test site was slow this morning. I wrote a bug report with the times.', -1, '10:12'),
    ('general', 'ivan', 'This draft is useless. Did anybody even think before writing it?', -1, '14:31'),
    ('general', 'lucia', 'Two venues have answered. I will compare the prices today.', -1, '15:02'),
    ('leadership', 'founder', 'Budget for the workshop: can we stay below 4,000?', -2, '16:10'),
    ('leadership', 'tomas', 'With the smaller venue, yes. I will add the numbers to the project.', -2, '16:25'),
    ('leadership', 'helen', 'Ask the venue for a lower price on a weekday. It often works.', -1, '09:40'),
    ('website', 'mira', 'The icons are ready to look at. I made the lines a little thicker.', -1, '11:03'),
    ('website', 'daniel', 'Much better on a small screen. I will put them in today.', -1, '11:15'),
    ('website', 'kenji', 'Please add your hours before the end of the week.', -1, '16:45'),
    ('workshop', 'lucia', 'The venue at the river has 70 seats and a lift.', -1, '13:20'),
    ('workshop', 'noor', 'I like it. Can we see it on Thursday?', -1, '13:32'),
    ('lunch', 'mira', 'Noodles or the market?', -1, '11:50'),
    ('lunch', 'daniel', 'Market. They have the good bread today.', -1, '11:52')
  ) m (place, person, text, day, at) JOIN profiles p ON p.id = demo_id(m.person);

  INSERT INTO polls (id, creator_id, channel, question, created_at) VALUES (demo_id('poll'), demo_id('lucia'), 'general', 'Which day suits you for the team lunch?', demo_time(-1, '15:10'));
  INSERT INTO poll_options (id, poll_id, text, option_order) SELECT demo_id('poll ' || day), demo_id('poll'), day, position FROM (VALUES ('Tuesday', 0), ('Wednesday', 1), ('Friday', 2)) o (day, position);
  INSERT INTO poll_votes (poll_id, option_id, voter_id, voter_name, voter_email)
  SELECT demo_id('poll'), demo_id('poll ' || v.day), p.id, p.full_name, p.email
  FROM (VALUES ('kenji', 'Tuesday'), ('grace', 'Friday'), ('samir', 'Friday'), ('noor', 'Wednesday'), ('tomas', 'Friday')) v (person, day) JOIN profiles p ON p.id = demo_id(v.person);
  INSERT INTO messages (id, sender_id, sender_name, sender_email, sender_role, content, channel, metadata, created_at)
  SELECT demo_id('message poll'), id, full_name, email, role, '📊 Poll: Which day suits you for the team lunch?', 'general',
    jsonb_build_object('type', 'poll', 'poll_id', demo_id('poll'), 'question', 'Which day suits you for the team lunch?'), demo_time(-1, '15:10')
  FROM profiles WHERE id = demo_id('lucia');

  INSERT INTO direct_conversations (id, participant_one_id, participant_two_id)
  SELECT demo_id(one || ' and ' || two), LEAST(demo_id(one), demo_id(two)), GREATEST(demo_id(one), demo_id(two))
  FROM (VALUES ('founder', 'daniel'), ('daniel', 'mira'), ('founder', 'mira')) c (one, two);
  INSERT INTO direct_messages (conversation_id, sender_id, recipient_id, content, is_read, read_at, created_at)
  SELECT demo_id(chat), demo_id(sender), demo_id(recipient), text, is_read, CASE WHEN is_read THEN demo_time(day, at) END, demo_time(day, at)
  FROM (VALUES
    ('founder and daniel', 'founder', 'daniel', 'Will the booking form be ready for the testers?', true, -2, TIME '10:00'),
    ('founder and daniel', 'daniel', 'founder', 'Yes. Only the confirmation is missing, and that is half a day.', true, -2, '10:04'),
    ('daniel and mira', 'mira', 'daniel', 'Could you look at the menu on your old phone? It is cut off on mine.', true, -1, '09:30'),
    ('daniel and mira', 'daniel', 'mira', 'I see it too. There is a task for it now.', false, -1, '09:41'),
    ('founder and mira', 'mira', 'founder', 'I would like to take two days off next week. The request is in your list.', false, -1, '12:15')
  ) m (chat, sender, recipient, text, is_read, day, at);

  INSERT INTO content_reports (id, kind, subject_id, reason, note, content, place, reporter_id, reported_id, created_at)
  SELECT demo_id('report'), 'MESSAGE', id, 'HARASSMENT', 'This was about the work of a colleague, in front of everybody.', content, 'Team chat', demo_id('grace'), sender_id, demo_time(-1, '14:50')
  FROM messages WHERE id = demo_id('message This draft is useless. Did anybody even think before writing it?');

  INSERT INTO notes (id, author_id, title, content, category, visibility) VALUES
    (demo_id('note daniel'), demo_id('daniel'), 'Questions for the testers', E'Is it clear which time zone is shown?\nWhat do you expect after the booking?', 'GENERAL', 'PERSONAL'),
    (demo_id('note founder'), demo_id('founder'), 'Ideas for the next quarter', E'A shorter Monday meeting\nOne afternoon a month for learning', 'GENERAL', 'PERSONAL');

  -- Meetings -----------------------------------------------------------------
  INSERT INTO meetings (id, title, agenda, start_time, end_time, timezone, meeting_type, location, status, visibility, department_id, created_by, is_weekly_meeting, created_at)
  SELECT demo_id('meeting ' || m.key), m.title, m.agenda, demo_time(m.day, m.at), demo_time(m.day, m.at) + make_interval(mins => m.minutes), s.timezone, m.type, m.location, m.status, m.visibility, d.id, demo_id(m.author), m.weekly, demo_time(LEAST(m.day, 0) - 6, '09:00')
  FROM (VALUES
    ('last week', 'Weekly meeting', 'What went well, what is late, who needs help', -5, TIME '10:00', 45, 'ALL_HANDS', 'Big room', 'COMPLETED', 'ALL', NULL, 'founder', true),
    ('this week', 'Weekly meeting', 'What went well, what is late, who needs help', 1, '10:00', 45, 'ALL_HANDS', 'Big room', 'SCHEDULED', 'ALL', NULL, 'founder', true),
    ('review', 'Look at the booking form', 'Daniel shows the form, Samir tries to break it', 0, '15:00', 30, 'REVIEW', '', 'SCHEDULED', 'INVITED_ONLY', NULL, 'kenji', false),
    ('design', 'Design round', 'Icons and the poster', 2, '11:00', 60, 'DEPARTMENT_SYNC', '', 'SCHEDULED', 'DEPARTMENT_ONLY', 'Designing', 'noor', false),
    ('budget', 'Budget of the workshop', 'Venue, food, travel', 3, '14:00', 45, 'STRATEGY', '', 'SCHEDULED', 'LEADERSHIP_ONLY', NULL, 'founder', false)
  ) m (key, title, agenda, day, at, minutes, type, location, status, visibility, department, author, weekly)
  CROSS JOIN workspace_settings s LEFT JOIN departments d ON d.name = m.department;

  INSERT INTO meeting_participants (meeting_id, profile_id, status)
  SELECT demo_id('meeting ' || meeting), demo_id(person), status
  FROM (
    SELECT * FROM (VALUES
      ('review', 'kenji', 'ACCEPTED'), ('review', 'daniel', 'ACCEPTED'), ('review', 'samir', 'ACCEPTED'), ('review', 'mira', 'INVITED'),
      ('design', 'noor', 'ACCEPTED'), ('design', 'mira', 'ACCEPTED'), ('budget', 'founder', 'ACCEPTED'), ('budget', 'tomas', 'ACCEPTED'), ('budget', 'helen', 'TENTATIVE')
    ) p (meeting, person, status)
    UNION ALL
    SELECT w.meeting, p.person, CASE w.meeting WHEN 'last week' THEN 'ATTENDED' ELSE 'INVITED' END
    FROM (VALUES ('last week'), ('this week')) w (meeting) CROSS JOIN unnest(ARRAY['founder', 'daniel', 'mira', 'tomas', 'kenji', 'lucia', 'samir', 'grace', 'ivan', 'noor']) p (person)
  ) everybody;

  INSERT INTO meeting_workspaces (meeting_id, objectives, notes, summary, summary_by, summary_at)
  VALUES (demo_id('meeting last week'), 'Everybody knows what is late and why.', E'Testers start next week.\nThe old articles take longer than planned.\nThe workshop needs a venue before anything else.',
    'The website goes to testers next week. The venue of the workshop is decided first.', demo_id('founder'), demo_time(-5, '11:00'));
  INSERT INTO meeting_items (meeting_id, kind, body, owner_id, due_on, is_done, created_by)
  SELECT demo_id('meeting last week'), kind, body, demo_id(owner), demo_day(due), done, demo_id('founder')
  FROM (VALUES
    ('DECISION', 'We launch without the shop. It follows later.', NULL, NULL, false),
    ('ACTION', 'Compare three venues and bring the prices', 'lucia', 1, false),
    ('ACTION', 'Send the testers the address of the test site', 'kenji', -2, true)
  ) i (kind, body, owner, due, done);

  INSERT INTO meeting_attendance_sessions (id, meeting_id, started_by, status, verified_at, started_at, expires_at, closed_at)
  SELECT demo_id('attendance'), demo_id('meeting last week'), demo_id('founder'), 'CLOSED', t, t, t + interval '5 minutes', t + interval '5 minutes' FROM demo_time(-5, '10:02') t;
  INSERT INTO meeting_attendance (meeting_id, user_id, attendance_session_id, status, marked_by, marked_at, correction_note)
  SELECT demo_id('meeting last week'), demo_id(person), demo_id('attendance'), CASE person WHEN 'ivan' THEN 'ABSENT' ELSE 'PRESENT' END, demo_id('founder'), demo_time(-5, '10:10'), 'Entered by hand, because the demo keeps no photos.'
  FROM unnest(ARRAY['daniel', 'mira', 'tomas', 'kenji', 'lucia', 'samir', 'grace', 'ivan', 'noor']) person;

  -- Leave, requests, time and money --------------------------------------------
  INSERT INTO leave_entitlements (profile_id, category_id, year, days, basis, set_by)
  SELECT p.id, c.id, y.year, 18, 'The same for everybody', demo_id('founder')
  FROM profiles p CROSS JOIN leave_categories c CROSS JOIN (SELECT DISTINCT extract(year FROM demo_day(n)) AS year FROM unnest(ARRAY[-3, 0, 9]) n) y WHERE c.name = 'Casual leave';

  INSERT INTO leaves (id, profile_id, category_id, starts_on, ends_on, days, basis, reason, status, created_at)
  SELECT demo_id('leave ' || l.person), demo_id(l.person), c.id, demo_day(l.day), demo_day(l.day), 1, '{"weekdays": [1, 2, 3, 4, 5], "holidays": []}', l.reason, l.status, demo_time(-3, '09:00')
  FROM (VALUES ('ivan', 'Casual leave', 0, 'Moving house', 'APPROVED'), ('grace', 'Work from home', 1, '', 'APPROVED'), ('daniel', 'Casual leave', 7, 'A long weekend', 'PENDING'), ('mira', 'Casual leave', 6, 'Visiting my family', 'PENDING')) l (person, kind, day, reason, status)
  JOIN leave_categories c ON c.name = l.kind;

  -- Last week of two people. One sheet waits for a decision, the other is approved.
  INSERT INTO time_entries (profile_id, task_id, project_id, description, work_date, seconds, is_billable)
  SELECT demo_id(e.person), demo_id('task ' || e.task), demo_id('website'), e.text, v_monday - 7 + e.weekday, e.hours * 3600, true
  FROM (VALUES
    ('daniel', 'Build the booking form', 'Calendar', 0, 6), ('daniel', 'Build the booking form', 'Free times', 1, 7), ('daniel', 'Build the booking form', 'Time zones', 2, 5), ('daniel', 'Fix the menu on small screens', 'Finding the cause', 3, 2),
    ('mira', 'Draw the icons for the services', 'Sketches', 0, 5), ('mira', 'Draw the icons for the services', 'Clean lines', 2, 6), ('mira', 'Check colours for contrast', 'Light pages', 3, 4)
  ) e (person, task, text, weekday, hours);
  INSERT INTO timesheets (id, profile_id, week_start, status, seconds, submitted_at, decided_at)
  SELECT demo_id('sheet ' || person), demo_id(person), v_monday - 7, status, (SELECT sum(seconds) FROM time_entries WHERE profile_id = demo_id(person)), demo_time(-2, '17:00'), CASE status WHEN 'APPROVED' THEN demo_time(-1, '09:00') END
  FROM (VALUES ('daniel', 'SUBMITTED'), ('mira', 'APPROVED')) s (person, status);

  INSERT INTO expenses (id, profile_id, category_id, title, purpose, amount, currency, spent_on, project_id, status, submitted_at, decided_at, reimbursed_on, reimbursed_by, created_at)
  SELECT demo_id('expense ' || e.person), demo_id(e.person), c.id, e.title, e.purpose, e.amount, 'EUR', demo_day(e.day), demo_id(e.project), e.status, demo_time(e.day, '17:00'),
    CASE e.status WHEN 'REIMBURSED' THEN demo_time(e.day + 1, '09:00') END, CASE e.status WHEN 'REIMBURSED' THEN demo_day(e.day + 2) END, CASE e.status WHEN 'REIMBURSED' THEN demo_id('founder') END, demo_time(e.day, '16:55')
  FROM (VALUES ('lucia', 'Travel', 'Train to the venue', 'Looking at the rooms', 38.40, -2, 'workshop', 'IN_REVIEW'), ('mira', 'Equipment', 'Pens and paper', 'Sketches for the icons', 21.90, -12, 'website', 'REIMBURSED')) e (person, category, title, purpose, amount, day, project, status)
  JOIN expense_categories c ON c.name = e.category;
  INSERT INTO project_budgets (project_id, currency, amount, updated_by) VALUES (demo_id('workshop'), 'EUR', 4000, demo_id('founder')), (demo_id('website'), 'EUR', 6500, demo_id('founder'));

  INSERT INTO requests (id, category_id, requester_id, title, description, subject_id, due_at, submitted_at, status, decided_at)
  SELECT demo_id('request ' || r.key), c.id, demo_id(r.person), r.title, r.text, CASE c.kind WHEN 'GENERAL' THEN NULL ELSE demo_id(r.key) END, demo_time(3, '17:00'), demo_time(-2, '17:00'), r.status, CASE r.status WHEN 'APPROVED' THEN demo_time(-1, '09:00') END
  FROM (VALUES
    ('leave daniel', 'LEAVE', 'daniel', 'Casual leave, ' || to_char(demo_day(7), 'FMDD FMMonth YYYY'), E'1 working day.\n\nA long weekend', 'PENDING'),
    ('leave mira', 'LEAVE', 'mira', 'Casual leave, ' || to_char(demo_day(6), 'FMDD FMMonth YYYY'), E'1 working day.\n\nVisiting my family', 'PENDING'),
    ('sheet daniel', 'TIMESHEET', 'daniel', 'Timesheet, week of ' || to_char(v_monday - 7, 'FMDD FMMonth YYYY'), '20.0 hours', 'PENDING'),
    ('sheet mira', 'TIMESHEET', 'mira', 'Timesheet, week of ' || to_char(v_monday - 7, 'FMDD FMMonth YYYY'), '15.0 hours', 'APPROVED'),
    ('expense lucia', 'EXPENSE', 'lucia', 'Expense: Train to the venue', '38.40 EUR', 'PENDING')
  ) r (key, kind, person, title, text, status)
  JOIN LATERAL (SELECT * FROM request_categories WHERE kind = r.kind ORDER BY key LIMIT 1) c ON true;
  INSERT INTO request_stages (request_id, position, approver_id, status, decided_by, decided_at)
  SELECT demo_id('request ' || key), 0, demo_id(approver), CASE status WHEN 'APPROVED' THEN 'APPROVED' ELSE 'CURRENT' END, CASE status WHEN 'APPROVED' THEN demo_id(approver) END, CASE status WHEN 'APPROVED' THEN demo_time(-1, '09:00') END
  FROM (VALUES ('leave daniel', 'kenji', 'PENDING'), ('leave mira', 'founder', 'PENDING'), ('sheet daniel', 'founder', 'PENDING'), ('sheet mira', 'noor', 'APPROVED'), ('expense lucia', 'founder', 'PENDING')) s (key, approver, status);
  UPDATE leaves SET request_id = demo_id('request leave ' || p.key) FROM (VALUES ('daniel'), ('mira')) p (key) WHERE leaves.id = demo_id('leave ' || p.key);
  UPDATE timesheets SET request_id = demo_id('request sheet ' || p.key) FROM (VALUES ('daniel'), ('mira')) p (key) WHERE timesheets.id = demo_id('sheet ' || p.key);
  UPDATE expenses SET request_id = demo_id('request expense lucia') WHERE id = demo_id('expense lucia');

  -- Goals --------------------------------------------------------------------
  INSERT INTO goals (id, parent_id, level, title, description, owner_id, department_id, project_id, starts_on, target_on, priority, visibility, created_by)
  SELECT demo_id('goal ' || g.key), demo_id('goal ' || g.parent), g.level, g.title, g.text, demo_id(g.owner), d.id, demo_id(g.project), demo_day(-30), demo_day(g.due), g.priority, 'WORKSPACE', demo_id('founder')
  FROM (VALUES
    ('visitors', NULL, 'ORGANIZATION', 'More people find us and get in touch', 'The new website and the workshop both count towards it.', 'founder', NULL, NULL, 50, 'HIGH'),
    ('launch', 'visitors', 'DEPARTMENT', 'Launch the new website on time', '', 'kenji', 'Development', 'website', 15, 'HIGH'),
    ('contrast', 'launch', 'INDIVIDUAL', 'Every page can be read by everybody', 'Contrast, text size and order of the content.', 'mira', NULL, 'website', 12, 'MEDIUM')
  ) g (key, parent, level, title, text, owner, department, project, due, priority) LEFT JOIN departments d ON d.name = g.department;
  INSERT INTO key_results (id, goal_id, title, kind, start_value, target_value, current_value, unit, project_id, sort_order, updated_by)
  SELECT demo_id('result ' || title), demo_id('goal ' || goal), title, kind, first, target, now_at, unit, demo_id(project), position, demo_id(owner)
  FROM (VALUES
    ('visitors', 'Calls booked in a month', 'NUMERIC', 5, 25, 11, 'calls', NULL, 0, 'founder'), ('visitors', 'Guests at the workshop', 'NUMERIC', 0, 60, 0, 'guests', NULL, 1, 'lucia'),
    ('launch', 'Work on the project', 'PROJECT', 0, 100, 0, '', 'website', 0, 'kenji'), ('contrast', 'Pages checked', 'NUMERIC', 0, 7, 4, 'pages', NULL, 0, 'mira')
  ) r (goal, title, kind, first, target, now_at, unit, project, position, owner);
  INSERT INTO goal_checkins (goal_id, author_id, progress, confidence, achievements, risks, next_steps, created_at)
  VALUES (demo_id('goal launch'), demo_id('kenji'), 55, 'MEDIUM', 'All pages are designed, and booking works on the test site.', 'Moving the old articles takes longer than planned.', 'Invite the testers', demo_time(-2, '16:30'));

  -- Knowledge ----------------------------------------------------------------
  INSERT INTO kb_spaces (id, name, description, access, created_by) VALUES (demo_id('space'), 'Team handbook', 'How we work', 'WORKSPACE', demo_id('grace'));
  INSERT INTO kb_articles (id, space_id, owner_id, category, title, body, tags, version, published_at, published_by, created_at)
  SELECT demo_id('article ' || title), demo_id('space'), demo_id('grace'), category, title, body, tags, 1, demo_time(day, '10:00'), demo_id('grace'), demo_time(day, '09:00')
  FROM (VALUES
    ('Your first week', 'ONBOARDING', E'## Before you start\n\nYour computer and your account are ready on the first morning.\n\n## The first days\n\n1. Meet your department.\n2. Read this handbook, and ask about everything that is unclear.\n3. Finish one small task and show it to somebody.\n\n## Who helps\n\nThe manager of your department is there for every question.', ARRAY['start', 'people'], -12),
    ('Working from home', 'POLICY', E'Everybody may work from home up to two days a week.\n\n- Ask for the day under **Leave**, so that the calendar shows it.\n- Be reachable in the chat between 10:00 and 15:00.\n- Meetings with clients stay in the office unless the client prefers a call.', ARRAY['leave'], -2),
    ('How we release', 'PROCESS', E'1. Every change is tested by somebody who did not write it.\n2. We release from Monday to Thursday, never late in the day.\n3. If something breaks, go back to the version before. Look for the cause afterwards.', ARRAY['development'], -20)
  ) a (title, category, body, tags, day);
  INSERT INTO kb_versions (article_id, version, title, body, tags, note, author_id, created_at) SELECT id, 1, title, body, tags, 'First version', owner_id, published_at FROM kb_articles;

  -- Clients ------------------------------------------------------------------
  INSERT INTO clients (id, name, kind, status, website, industry, notes, owner_id, created_by) VALUES
    (demo_id('client'), 'Harbour Bakery (example)', 'COMPANY', 'ACTIVE', 'https://www.example.com', 'Food', 'Three shops. Decisions are made on Mondays.', demo_id('lucia'), demo_id('founder'));
  INSERT INTO client_contacts (id, client_id, full_name, position, email) VALUES (demo_id('contact'), demo_id('client'), 'Paul Example', 'Owner', 'paul@example.com');
  INSERT INTO client_team (client_id, profile_id) VALUES (demo_id('client'), demo_id('lucia')), (demo_id('client'), demo_id('mira'));
  INSERT INTO client_deals (id, client_id, contact_id, title, description, source, stage, value, currency, close_on, owner_id, created_by) VALUES
    (demo_id('deal'), demo_id('client'), demo_id('contact'), 'Ordering page', 'Customers order bread in the evening and collect it in the morning.', 'Recommendation', 'PROPOSAL', 3200, 'EUR', demo_day(10), demo_id('lucia'), demo_id('founder'));
  INSERT INTO client_notes (client_id, deal_id, contact_id, kind, body, happened_at, author_id, follow_up_on, follow_up_by) VALUES
    (demo_id('client'), demo_id('deal'), demo_id('contact'), 'CALL', 'Likes the proposal and asks for an example with three shops.', demo_time(-3, '11:30'), demo_id('lucia'), demo_day(2), demo_id('lucia'));

  -- Everything else ----------------------------------------------------------
  INSERT INTO kudos (id, kind, message, project_id, sender_id, created_at) VALUES
    (demo_id('kudos 1'), 'COLLABORATION', 'Thank you for testing the calendar twice, although you had enough to do.', demo_id('website'), demo_id('daniel'), demo_time(-2, '14:00')),
    (demo_id('kudos 2'), 'PROJECT', 'The new pages look calm and clear. Well done.', demo_id('website'), demo_id('founder'), demo_time(-4, '14:00'));
  INSERT INTO kudos_recipients (kudos_id, profile_id) VALUES (demo_id('kudos 1'), demo_id('samir')), (demo_id('kudos 2'), demo_id('mira'));

  INSERT INTO skills (id, name, kind, created_by) SELECT demo_id('skill ' || name), name, kind, demo_id('founder') FROM (VALUES ('JavaScript', 'TECHNICAL'), ('Interface design', 'TECHNICAL'), ('Accessibility', 'TECHNICAL'), ('Presenting', 'SOFT')) s (name, kind);
  INSERT INTO person_skills (profile_id, skill_id, self_level, self_at, manager_level, manager_id, verified_at)
  SELECT demo_id(person), demo_id('skill ' || skill), level, now(), checked, demo_id(manager), CASE WHEN checked IS NOT NULL THEN demo_time(-10, '10:00') END
  FROM (VALUES ('daniel', 'JavaScript', 3, 3, 'kenji'), ('daniel', 'Presenting', 2, NULL, NULL), ('mira', 'Interface design', 4, 4, 'noor'), ('mira', 'Accessibility', 2, NULL, NULL), ('samir', 'Accessibility', 4, NULL, NULL)) s (person, skill, level, checked, manager);

  INSERT INTO bug_reports (id, title, description, steps_to_reproduce, severity, status, reported_by, reporter_name, reporter_email, created_at)
  SELECT demo_id('bug'), 'The test site is slow in the morning', 'Pages need about eight seconds before anything appears.', E'1. Open the test site before nine\n2. Go to the list of articles', 'MEDIUM', 'OPEN', id, full_name, email, demo_time(-1, '10:05') FROM profiles WHERE id = demo_id('samir');
  INSERT INTO incidents (id, title, description, type, severity, status, service, impact, owner_id, reporter_id, root_cause, resolution, detected_at, resolved_at, created_at) VALUES
    (demo_id('incident'), 'E-mails arrived late', 'Messages to clients waited for up to two hours.', 'PERFORMANCE', 'P2', 'RESOLVED', 'E-mail', 'Three clients got their answer late.', demo_id('ivan'), demo_id('tomas'), 'The disk of the mail server was full.', 'Old logs were deleted, and a warning now comes at 80 percent.', demo_time(-9, '09:15'), demo_time(-9, '11:40'), demo_time(-9, '09:20'));
  INSERT INTO incident_updates (incident_id, kind, body, status, author_id, created_at) VALUES
    (demo_id('incident'), 'NOTE', 'The queue holds 180 messages.', NULL, demo_id('ivan'), demo_time(-9, '09:40')), (demo_id('incident'), 'STATUS', 'All messages are delivered.', 'RESOLVED', demo_id('ivan'), demo_time(-9, '11:40'));

  INSERT INTO surveys (id, title, introduction, kind, is_anonymous, min_answers, closes_on, created_by, created_at) VALUES (demo_id('survey'), 'How was this month?', 'Three questions, two minutes. Nobody sees who answered what.', 'PULSE', true, 4, demo_day(8), demo_id('founder'), demo_time(-1, '09:00'));
  INSERT INTO survey_questions (survey_id, position, kind, body, options) VALUES
    (demo_id('survey'), 0, 'SCALE', 'I know what is expected of me.', '{}'), (demo_id('survey'), 1, 'CHOICE', 'Our weekly meeting is', ARRAY['too short', 'just right', 'too long']), (demo_id('survey'), 2, 'TEXT', 'What should we change first?', '{}');
  INSERT INTO suggestions (id, body, audience, is_anonymous, author_id, month, visible_from, status, reply, reply_by) VALUES
    (demo_id('suggestion'), 'Could we keep one afternoon a week free of meetings?', 'ALL', false, demo_id('samir'), date_trunc('month', demo_day(-4))::date, demo_time(-4, '10:00'), 'PLANNED', 'Good idea. We try Wednesday from next month.', demo_id('founder'));
  INSERT INTO holidays (day, name, created_by) VALUES (demo_day(25), 'Company day', demo_id('founder'));

  -- The triggers wrote a notification for each task just now. In the demo they came with the tasks, and most were read.
  UPDATE collaboration_notifications n SET created_at = t.created_at, is_read = t.status <> 'TODO' FROM tasks t WHERE t.id = n.reference_id;
  UPDATE collaboration_notifications SET created_at = demo_time(-2, '17:00') WHERE created_at >= now();
END;
$$;

REVOKE ALL ON FUNCTION private.demo_id(TEXT), private.demo_day(INTEGER), private.demo_time(INTEGER, TIME), private.fill_demo() FROM PUBLIC, anon, authenticated, service_role;
