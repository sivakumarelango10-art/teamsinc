import React from 'react';
import { Link } from 'react-router-dom';

/** Opens a person's profile. Without a person (unassigned, deleted) it is plain content. */
const PersonLink = ({ person, className = '', children, ...rest }) => (
  person?.id
    ? (
      <Link to={`/profile/${person.id}`} onClick={(event) => event.stopPropagation()} className={`${className} hover:underline`} {...rest}>
        {children}
      </Link>
    )
    : <span className={className} {...rest}>{children}</span>
);

export default PersonLink;
