// HTTP layer for horizon scanning: the caller's scans, and the feed of
// developments they find.

import { Router, type Request, type Response } from "express";
import type { ParamsFlatDictionary } from "express-serve-static-core";
import { requireAuth } from "../../middleware/auth";
import { asyncRoute, routerErrorHandler } from "../../middleware/asyncRoute";
import { sendServiceFailure, type ServiceResult } from "../../lib/serviceResult";
import { createServerSupabase, type Db } from "../../lib/supabase";
import { resolveWorkspaceFilter, sendWorkspaceFailure } from "../../lib/workspace";
import {
  HORIZON_SOURCE_CATALOGUE,
  createHorizonScan,
  deleteHorizonScan,
  getHorizonScan,
  getHorizonUpdate,
  listHorizonScans,
  listHorizonUpdatePeople,
  listHorizonUpdates,
  proposeHorizonScan,
  runHorizonScanNow,
  setHorizonUpdateState,
  setHorizonUpdateStates,
  shareHorizonUpdate,
  unshareHorizonUpdate,
  updateHorizonScan,
} from "./horizon.service";

export const horizonRouter = Router();
horizonRouter.use(requireAuth);

type Req = Request<ParamsFlatDictionary>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An id that cannot exist is simply not found, rather than a database error.
for (const [param, detail] of [
  ["scanId", "Scan not found."],
  ["updateId", "Update not found."],
  ["personId", "Person not found."],
] as const) {
  horizonRouter.param(param, (_req, res, next, value) => {
    if (UUID_RE.test(String(value))) next();
    else res.status(404).json({ detail });
  });
}

/** Answer with what the service returned. */
const route = (
  service: (db: Db, userId: string, req: Req) => Promise<ServiceResult<unknown>>,
  status = 200,
) =>
  asyncRoute(async (req, res) => {
    const result = await service(createServerSupabase(), res.locals.userId as string, req);
    if (!result.ok) return void sendServiceFailure(res, result);
    if (status === 204) return void res.status(204).end();
    res.status(status).json(result.data);
  });

/** The same for a list, which is always one workspace's. */
const workspaceRoute = (
  service: (
    db: Db,
    args: { userId: string; workspace: string | null; query: unknown },
  ) => Promise<ServiceResult<unknown>>,
) =>
  asyncRoute(async (req: Req, res: Response) => {
    const db = createServerSupabase();
    const userId = res.locals.userId as string;
    const scope = await resolveWorkspaceFilter(db, userId, req.query.workspace);
    if (!scope.ok) return void sendWorkspaceFailure(res, scope);
    const result = await service(db, { userId, workspace: scope.workspace, query: req.query });
    if (!result.ok) return void sendServiceFailure(res, result);
    res.json(result.data);
  });

horizonRouter.get("/sources", (_req, res) => {
  res.json(HORIZON_SOURCE_CATALOGUE.map(({ name, jurisdiction, url }) => ({ name, jurisdiction, url })));
});

horizonRouter.post(
  "/scans/propose",
  route((db, userId, req) => proposeHorizonScan(db, { userId, body: req.body })),
);
horizonRouter.get("/scans", workspaceRoute(listHorizonScans));
horizonRouter.post(
  "/scans",
  route((db, userId, req) => createHorizonScan(db, { userId, body: req.body }), 201),
);
horizonRouter.get(
  "/scans/:scanId",
  route((db, userId, req) => getHorizonScan(db, { userId, scanId: req.params.scanId })),
);
horizonRouter.patch(
  "/scans/:scanId",
  route((db, userId, req) =>
    updateHorizonScan(db, { userId, scanId: req.params.scanId, body: req.body }),
  ),
);
horizonRouter.delete(
  "/scans/:scanId",
  route((db, userId, req) => deleteHorizonScan(db, { userId, scanId: req.params.scanId }), 204),
);
horizonRouter.post(
  "/scans/:scanId/run",
  route((db, userId, req) => runHorizonScanNow(db, { userId, scanId: req.params.scanId }), 202),
);

horizonRouter.get("/updates", workspaceRoute(listHorizonUpdates));
horizonRouter.patch(
  "/updates",
  route((db, userId, req) => setHorizonUpdateStates(db, { userId, body: req.body })),
);
horizonRouter.get(
  "/updates/:updateId",
  route((db, userId, req) => getHorizonUpdate(db, { userId, updateId: req.params.updateId })),
);
horizonRouter.patch(
  "/updates/:updateId",
  route((db, userId, req) =>
    setHorizonUpdateState(db, { userId, updateId: req.params.updateId, body: req.body }),
  ),
);

horizonRouter.get(
  "/updates/:updateId/people",
  route((db, userId, req) =>
    listHorizonUpdatePeople(db, { userId, updateId: req.params.updateId }),
  ),
);
horizonRouter.post(
  "/updates/:updateId/people",
  route((db, userId, req) =>
    shareHorizonUpdate(db, { userId, updateId: req.params.updateId, body: req.body }),
  ),
);
horizonRouter.delete(
  "/updates/:updateId/people/:personId",
  route((db, userId, req) =>
    unshareHorizonUpdate(db, {
      userId,
      updateId: req.params.updateId,
      personId: req.params.personId,
    }),
  ),
);

horizonRouter.use(routerErrorHandler("[horizon]"));
