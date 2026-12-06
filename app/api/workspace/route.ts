import { traceRequest } from '@/lib/observability/trace';
import { LOCAL_USER } from '@/lib/memory/local-user';
import { openDatabase, transaction } from '@/lib/memory/store';
import { failure, json, readBody } from '@/lib/memory/http';
import { applyWorkspaceAction, loadWorkspace } from '@/lib/workspace/service';

export const runtime = 'nodejs';

// 工作台的所有可见数据都来自本机 SQLite，不再返回演示种子。
export async function GET(request: Request) {
  return traceRequest(request, async () => {
    const db = await openDatabase();
    try { return json(await loadWorkspace(db, LOCAL_USER.id)); }
    catch (error) { return failure(error); }
    finally { db.close(); }
  });
}

// 每个写操作都在同一事务内完成，成功后返回完整的最新状态。
export async function POST(request: Request) {
  return traceRequest(request, async () => {
    const db = await openDatabase();
    try {
      const body = await readBody(request);
      await transaction(db, () => applyWorkspaceAction(db, LOCAL_USER.id, body));
      return json(await loadWorkspace(db, LOCAL_USER.id));
    } catch (error) { return failure(error); }
    finally { db.close(); }
  });
}
