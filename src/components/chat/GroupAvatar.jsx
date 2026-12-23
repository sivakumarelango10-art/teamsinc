import React, { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';

const SIZES = { md: 'h-10 w-10', xl: 'h-16 w-16' };

/** Violet people tile, so a group never looks like a person or a company channel. */
export const GroupAvatar = ({ src, size = 'md' }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <div className={`${SIZES[size]} flex shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-violet-800/80 bg-violet-950/60 text-violet-300`}>
      {src && !failed
        ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />
        : <UsersRound className="h-1/2 w-1/2" aria-hidden="true" />}
    </div>
  );
};

export default GroupAvatar;
