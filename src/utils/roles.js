const ROLE_PATHS = {
  FOUNDER: '/founder',
  ADMIN: '/admin',
  FOUNDING_ADVISOR: '/founding-advisor',
  MEMBER: '/member'
};

/** Where a role finds a page of its own area, e.g. '/admin/users'. */
export const getRolePath = (role, page = 'dashboard') => `${ROLE_PATHS[role] || ROLE_PATHS.MEMBER}/${page}`;

export const ROLE_LABELS = { FOUNDER: 'Founder', ADMIN: 'Admin', FOUNDING_ADVISOR: 'Founding advisor', MEMBER: 'Member' };
