import React, { useState } from 'react';
import { departmentsApi } from '../../api/departmentsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { Building2, Plus, Edit2, Trash2, X, UserPlus, Users, Bot } from 'lucide-react';
import ConfirmModal from '../../components/common/ConfirmModal';
import { Loaded } from '../../components/common/Loaded';
import { CardsSkeleton } from '../../components/common/loading';
import AIDepartmentModal from '../../components/departments/AIDepartmentModal';
import DepartmentMembersModal from '../../components/departments/DepartmentMembersModal';
import { FIELD, Field, FormDialog } from '../../components/common/FormDialog';
import { showError } from '../../utils/notices';
import Avatar from '../../components/common/Avatar';
import PersonLink from '../../components/common/PersonLink';

const DepartmentForm = ({ department, members, onSave, onClose }) => {
  const [values, setValues] = useState({ name: department?.name || '', description: department?.description || '', manager_id: department?.manager_id || '' });

  return (
    <FormDialog title={department ? 'Edit department' : 'Create a department'} submitLabel={department ? 'Save changes' : 'Create department'} failure="The department could not be saved." canSubmit={Boolean(values.name.trim())} onSubmit={() => onSave(values)} onClose={onClose}>
      <Field label="Name"><input data-autofocus required maxLength={120} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} className={FIELD} /></Field>
      <Field label="Description" optional><textarea rows={3} placeholder="What this department is responsible for" value={values.description} onChange={(e) => setValues({ ...values, description: e.target.value })} className={FIELD} /></Field>
      {department && (
        <Field label="Manager" optional>
          <select value={values.manager_id} onChange={(e) => setValues({ ...values, manager_id: e.target.value })} className={FIELD}>
            <option value="">Nobody</option>
            {members.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <span className="block font-normal leading-relaxed text-neutral-400">Approves leave, timesheets and requests of this department, and sees its availability and hours.</span>
        </Field>
      )}
    </FormDialog>
  );
};

const NOTHING = { departments: [], memberships: {} };

async function loadData() {
  const [departments, memberships] = await Promise.all([departmentsApi.getDepartments(), departmentsApi.getAllDepartmentMemberships()]);
  return { departments, memberships };
}

const Departments = () => {
  const { data, reload, ...state } = useLoaded(loadData, { tables: ['departments', 'department_members'], failure: 'Departments could not be loaded.' });
  const { departments, memberships } = data || NOTHING;

  // Modals state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [managingDeptMembers, setManagingDeptMembers] = useState(null);
  const [editingDept, setEditingDept] = useState(null);
  const [deleteConfirmDept, setDeleteConfirmDept] = useState(null);
  const [removing, setRemoving] = useState(null); // { department, person }

  const handleOpenCreate = () => {
    setEditingDept(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (dept) => {
    setEditingDept(dept);
    setIsModalOpen(true);
  };

  const handleSave = async (values) => {
    if (editingDept) await departmentsApi.updateDepartment(editingDept.id, values);
    else await departmentsApi.createDepartment(values);
    await reload();
  };

  const handleDelete = async () => {
    try {
      await departmentsApi.deleteDepartment(deleteConfirmDept.id);
      setDeleteConfirmDept(null);
      await reload();
    } catch (err) {
      showError(err, 'The department could not be deleted.');
    }
  };

  const handleRemoveMember = async () => {
    try {
      await departmentsApi.removeMemberFromDepartment(removing.department.id, removing.person.id);
      setRemoving(null);
      await reload();
    } catch (err) {
      showError(err, 'The member could not be removed.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Building2 className="w-7 h-7 text-white" />
            Department Management
          </h1>
          <p className="text-xs md:text-sm text-neutral-400 mt-1">
            Create departments and assign team members. Members can belong to multiple departments simultaneously without restrictions.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={() => setIsAiModalOpen(true)}
            className="px-3.5 py-2.5 text-xs font-bold text-purple-300 bg-purple-950/60 hover:bg-purple-900/80 border border-purple-800/80 rounded-xl transition shadow-md flex items-center gap-2 cursor-pointer"
            title="Use AI to architect and generate department structures"
          >
            <Bot className="w-4 h-4 text-purple-400" />
            <span>AI Architect</span>
          </button>

          <button
            onClick={handleOpenCreate}
            className="px-4 py-2.5 text-xs font-bold text-black bg-white hover:bg-neutral-200 rounded-xl transition shadow-md flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-black" />
            <span>Add Department</span>
          </button>
        </div>
      </div>

      <Loaded {...state} reload={reload} isEmpty={!data} skeleton={<CardsSkeleton label="the departments" />}>
      {departments.length === 0 ? (
        <div className="p-12 text-center border border-dashed border-neutral-800 rounded-3xl bg-neutral-950 flex flex-col items-center justify-center">
          <Building2 className="w-12 h-12 text-neutral-600 mb-3" />
          <h3 className="text-base font-bold text-white mb-1">No Departments Found</h3>
          <p className="text-xs text-neutral-400 mb-4 max-w-sm">
            Create your company departments manually or use the AI Architect to generate department structures instantly.
          </p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsAiModalOpen(true)}
              className="px-4 py-2 text-xs font-bold text-purple-300 bg-purple-950 border border-purple-800 rounded-xl hover:bg-purple-900 transition flex items-center gap-2"
            >
              <Bot className="w-4 h-4 text-purple-400" />
              <span>Use AI Architect</span>
            </button>
            <button
              onClick={handleOpenCreate}
              className="px-4 py-2 text-xs font-bold text-black bg-white rounded-xl hover:bg-neutral-200 transition flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Add Department</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {departments.map((dept) => {
            const deptMembers = memberships[dept.id] || [];

            return (
              <div
                key={dept.id}
                className="bg-neutral-950 rounded-2xl p-5 border border-neutral-800 flex flex-col justify-between hover:border-neutral-750 transition duration-200 group/card shadow-lg"
              >
                <div>
                  {/* Card Top Row */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="w-10 h-10 rounded-xl bg-neutral-900 text-white border border-neutral-800 flex items-center justify-center shadow-sm">
                      <Building2 className="w-5 h-5 text-neutral-200" />
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleOpenEdit(dept)}
                        className="p-1.5 text-neutral-400 hover:text-white hover:bg-neutral-900 rounded-lg transition cursor-pointer"
                        title="Edit Department"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setDeleteConfirmDept(dept)}
                        className="p-1.5 text-neutral-400 hover:text-red-400 hover:bg-red-950/30 rounded-lg transition cursor-pointer"
                        title="Delete Department"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Title & Description */}
                  <h3 className="text-base font-bold text-white mb-1.5 tracking-tight">{dept.name}</h3>
                  <p className="text-xs text-neutral-400 line-clamp-2 leading-relaxed mb-4 min-h-[32px]">
                    {dept.description || 'No description provided.'}
                  </p>
                  {dept.manager_id && <p className="mt-2 text-xs text-neutral-300">Manager: {memberships[dept.id]?.find(({ id }) => id === dept.manager_id)?.full_name || 'not in this department'}</p>}
                </div>

                {/* Assigned Members Section */}
                <div className="pt-4 border-t border-neutral-850 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs text-neutral-400 font-medium">
                      <Users className="w-3.5 h-3.5 text-neutral-500" />
                      <span>Assigned Members</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-900 text-neutral-300 font-bold border border-neutral-800">
                        {deptMembers.length}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setManagingDeptMembers(dept)}
                      className="px-2.5 py-1 text-[11px] font-bold text-neutral-200 hover:text-white bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 hover:border-neutral-700 rounded-lg transition flex items-center gap-1.5 cursor-pointer shadow-sm"
                      title="Manage department members"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-purple-400" />
                      <span>Assign</span>
                    </button>
                  </div>

                  {/* Members Pill List */}
                  {deptMembers.length > 0 ? (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 no-scrollbar">
                      {deptMembers.map((m) => (
                        <div
                          key={m.id}
                          className="flex items-center justify-between p-1.5 rounded-xl bg-neutral-900/60 border border-neutral-850 hover:border-neutral-750 transition text-xs group"
                        >
                          <PersonLink person={m} className="flex min-w-0 items-center gap-2">
                            <Avatar src={m.avatar_url} name={m.full_name} size="w-6 h-6 text-[10px]" />
                            <span className="truncate text-xs font-medium text-white">{m.full_name || 'Team Member'}</span>
                          </PersonLink>

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400 font-semibold uppercase">
                              {m.role}
                            </span>
                            <button
                              type="button"
                              onClick={() => setRemoving({ department: dept, person: m })}
                              aria-label={`Remove ${m.full_name} from ${dept.name}`}
                              className="p-1 text-neutral-500 hover:text-red-400 rounded-md transition cursor-pointer"
                              title="Remove from department"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setManagingDeptMembers(dept)}
                      className="w-full p-3 rounded-xl border border-dashed border-neutral-850 hover:border-neutral-750 bg-neutral-900/30 text-center cursor-pointer transition"
                    >
                      <p className="text-[11px] text-neutral-500 hover:text-neutral-300 flex items-center justify-center gap-1.5 font-medium">
                        <Plus className="w-3.5 h-3.5 text-neutral-400" />
                        <span>Assign team members</span>
                      </p>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </Loaded>

      {isModalOpen && <DepartmentForm department={editingDept} members={(memberships[editingDept?.id] || []).filter((person) => person.is_active)} onSave={handleSave} onClose={() => setIsModalOpen(false)} />}

      {/* Department Members Management Modal */}
      {managingDeptMembers && (
        <DepartmentMembersModal
          department={managingDeptMembers}
          onClose={() => setManagingDeptMembers(null)}
          onUpdated={reload}
        />
      )}

      {/* Delete Confirmation */}
      <ConfirmModal
        isOpen={Boolean(deleteConfirmDept)}
        title="Delete Department"
        message={`Are you sure you want to delete "${deleteConfirmDept?.name}"? Tasks and assignments linked to this department will be unassigned.`}
        confirmText="Delete Department"
        onConfirm={handleDelete}
        onCancel={() => setDeleteConfirmDept(null)}
      />

      <ConfirmModal
        isOpen={Boolean(removing)}
        title={`Remove ${removing?.person.full_name}?`}
        message={`They leave ${removing?.department.name} and no longer see what belongs to it. Their tasks stay.`}
        confirmText="Remove"
        onConfirm={handleRemoveMember}
        onCancel={() => setRemoving(null)}
      />

      {/* AI Department Architect Modal */}
      <AIDepartmentModal
        isOpen={isAiModalOpen}
        onClose={() => setIsAiModalOpen(false)}
        currentDepartments={departments}
        onCreated={reload}
      />
    </div>
  );
};

export default Departments;
