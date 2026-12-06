import { LOCAL_USER } from './local-user';
import { openDatabase } from './store';
import type { LearningContext } from '../skill/store';

export async function withLearningContext<T>(work: (context: LearningContext) => Promise<T>) {
  const db = await openDatabase();
  try { return await work({ db, owner: LOCAL_USER.id }); }
  finally { db.close(); }
}
