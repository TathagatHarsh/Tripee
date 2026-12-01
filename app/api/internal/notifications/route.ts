import { workerAuthorised } from "@/lib/workerAuth";
import { dispatchPendingNotifications } from "@/lib/notifications";

export async function POST(req: Request) {
  if (!workerAuthorised(req, process.env.NOTIFICATION_WORKER_SECRET)) {
    return Response.json({ error: "Not authorised" }, { status: 401 });
  }

  return Response.json(await dispatchPendingNotifications());
}

