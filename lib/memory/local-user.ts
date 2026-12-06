import type { Database } from './store';

/**
 * 本地单用户学习助手：打开即用，不需要登录。
 * 所有业务数据都归属这一个固定身份；users 表对 records/tasks 等有外键约束，
 * 因此每次打开数据库时都会确保该行存在。
 */
export const LOCAL_USER = { id: 'local-owner', name: '本地用户' } as const;

export async function ensureLocalUser(db: Database) {
  await db.prepare('INSERT OR IGNORE INTO users(id,name,password) VALUES(?,?,?)')
    .run(LOCAL_USER.id, LOCAL_USER.name, '');
}
