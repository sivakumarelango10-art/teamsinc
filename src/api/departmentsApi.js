import { supabase } from './supabase.js';
import { deleteRow } from './deleteRow.js';

const MEMBER = 'user:profiles!department_members_user_id_fkey(id, full_name, email, role, is_active, avatar_url)';

const toDepartment = ({ name, description, manager_id: managerId }) => {
  if (!name?.trim()) throw new Error('Department name is required.');
  return { name: name.trim(), description: description || '', ...(managerId !== undefined && { manager_id: managerId || null }) };
};

const throwNameTaken = (error, name) => {
  throw error.code === '23505' ? new Error(`A department named "${name.trim()}" already exists.`) : error;
};

export const departmentsApi = {
  async getDepartments() {
    const { data, error } = await supabase.from('departments').select('*').order('name');
    if (error) throw error;
    return data;
  },

  async createDepartment(input) {
    const { data, error } = await supabase.from('departments').insert(toDepartment(input)).select().single();
    if (error) throwNameTaken(error, input.name);
    return data;
  },

  async updateDepartment(id, input) {
    const { data, error } = await supabase.from('departments').update(toDepartment(input)).eq('id', id).select().single();
    if (error) throwNameTaken(error, input.name);
    return data;
  },

  deleteDepartment: (id) => deleteRow('departments', id),

  async getDepartmentMembers(departmentId) {
    const { data, error } = await supabase.from('department_members').select(MEMBER).eq('department_id', departmentId);
    if (error) throw error;
    return data.map((row) => row.user).filter(Boolean);
  },

  /** Members by department: { [departmentId]: [profile, ...] } */
  async getAllDepartmentMemberships() {
    const { data, error } = await supabase.from('department_members').select(`department_id, ${MEMBER}`);
    if (error) throw error;
    const members = {};
    for (const { department_id: id, user } of data) {
      if (user) (members[id] ||= []).push(user);
    }
    return members;
  },

  /** Changes only what differs between both lists of ids. New people go in before others are taken out. */
  async changeDepartmentMembers(departmentId, before, after) {
    const added = after.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !after.includes(id));
    if (added.length > 0) {
      const { error } = await supabase
        .from('department_members')
        .upsert(added.map((user_id) => ({ department_id: departmentId, user_id })), {
          onConflict: 'department_id,user_id', ignoreDuplicates: true
        });
      if (error) throw error;
    }
    if (removed.length > 0) {
      const { error } = await supabase.from('department_members').delete().eq('department_id', departmentId).in('user_id', removed);
      if (error) throw error;
    }
  },

  async removeMemberFromDepartment(departmentId, userId) {
    const { error } = await supabase.from('department_members').delete()
      .eq('department_id', departmentId).eq('user_id', userId);
    if (error) throw error;
  },

  async getUserDepartments(userId) {
    const { data, error } = await supabase
      .from('department_members')
      .select('department:departments!department_members_department_id_fkey(id, name, description)')
      .eq('user_id', userId);
    if (error) throw error;
    return data.map((row) => row.department).filter(Boolean);
  }
};
