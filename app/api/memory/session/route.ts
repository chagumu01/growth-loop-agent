import { traceRequest } from '@/lib/observability/trace';
import { LOCAL_USER } from '@/lib/memory/local-user';
import { json } from '@/lib/memory/http';

export const runtime = 'nodejs';

// 本地单用户助手：不再提供登录、注册或退出，只暴露固定的本机身份。
export async function GET(request: Request) {
  return traceRequest(request, async () => json({ user: LOCAL_USER }));
}
