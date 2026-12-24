export const CATEGORY_LABELS = { GUIDE: 'Guide', POLICY: 'Policy', PROCESS: 'Process', REFERENCE: 'Reference', ONBOARDING: 'Onboarding', OTHER: 'Other' };
export const ACCESS_LABELS = { WORKSPACE: 'Everybody in the workspace', DEPARTMENT: 'One department', PROJECT: 'The team of a project', RESTRICTED: 'Only chosen people' };
/** ['Rules', 'Rules / Travel', …] with their ids, in the order of a tree. */
export function folderTree(folders, parentId = null, above = '', depth = 0) {
  return folders.filter((folder) => folder.parentId === parentId).flatMap((folder) => {
    const path = above ? `${above} / ${folder.name}` : folder.name;
    return [{ ...folder, path, depth }, ...folderTree(folders, folder.id, path, depth + 1)];
  });
}
