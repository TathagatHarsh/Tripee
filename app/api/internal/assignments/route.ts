import { workerAuthorised } from "@/lib/workerAuth";
import { runAssignmentWorker } from "@/lib/assignment";
import { runCustomRequestWorker } from "@/lib/customRequests";
export const maxDuration = 60;
export async function POST(req: Request) {
  if (!workerAuthorised(req, process.env.ASSIGNMENT_WORKER_SECRET))
    return Response.json({ error: "Not authorised" }, { status: 401 });
  return Response.json({ ...(await runAssignmentWorker()), custom: await runCustomRequestWorker() });
}
