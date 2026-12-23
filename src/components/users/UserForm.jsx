import React, { useState } from 'react';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';

const UserDialog = ({ onClose, onSubmit, initialData }) => {
  const [user, setUser] = useState(() => ({
    full_name: initialData?.full_name || '',
    email: initialData?.email || '',
    role: initialData?.role || 'MEMBER',
    is_active: initialData?.is_active ?? true
  }));
  const change = (values) => setUser((prev) => ({ ...prev, ...values }));
  // A new user can come with a preset role, so only an id means that somebody is being edited.
  const isEditing = Boolean(initialData?.id);
  const isFounder = isEditing && initialData.role === 'FOUNDER';

  return (
    <FormDialog
      title={isEditing ? 'Edit user' : 'Add a user'}
      submitLabel={isEditing ? 'Save changes' : 'Add user'}
      failure="The user could not be saved."
      canSubmit={Boolean(user.full_name.trim() && user.email.trim())}
      onSubmit={() => onSubmit(user)}
      onClose={onClose}
    >
      <Field label="Full name"><input data-autofocus required maxLength={120} value={user.full_name} onChange={(e) => change({ full_name: e.target.value })} className={FIELD} /></Field>
      <Field label="Google account email"><input type="email" required disabled={isEditing} value={user.email} onChange={(e) => change({ email: e.target.value })} className={FIELD} /></Field>
      <Field label="Role">
        <select disabled={isFounder} value={user.role} onChange={(e) => change({ role: e.target.value })} className={FIELD}>
          <option value="MEMBER">Member</option>
          <option value="ADMIN">Admin (manages tasks)</option>
          <option value="FOUNDING_ADVISOR">Founding Advisor (sees everything)</option>
          <option value="FOUNDER">Founder (full access)</option>
        </select>
      </Field>
      {isFounder
        ? <p className="text-xs text-neutral-400">The Founder&apos;s role and access cannot be changed here.</p>
        : <CheckField label="Active account" hint="People without an active account cannot sign in." checked={user.is_active} onChange={(checked) => change({ is_active: checked })} />}
    </FormDialog>
  );
};

const UserForm = ({ isOpen, ...props }) => (isOpen ? <UserDialog {...props} /> : null);

export default UserForm;
