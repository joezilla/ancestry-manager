/**
 * Story 22.1 — research to-dos over HTTP (the web app):
 *   GET   /api/todos?subject=P-…&status=open,done&kind=…   list
 *   GET   /api/todos/:id                                   one, with details
 *   POST  /api/todos                                       add (as you)
 *   PATCH /api/todos/:id                                   update / close (as you)
 * Written directly, like the MCP tools (see operations/todos.ts).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerContext } from '../context.js';
import { isProblemDetails, notFoundProblem, validationProblem } from '../problem-details.js';
import { sendProblem } from '../plugins/error-handler.js';
import {
  TODO_ID,
  executeCreateTodo,
  executeListTodos,
  executeUpdateTodo,
  loadTodo,
  parseCreateTodoArgs,
  parseListTodosArgs,
  parseUpdateTodoArgs,
} from '../operations/todos.js';
import { actingHumanProvenance } from '../auth/acting.js';

export function registerTodoRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/todos', async (request: FastifyRequest<{ Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const parsed = parseListTodosArgs(request.query ?? {}, request.requestId);
    if (isProblemDetails(parsed)) return sendProblem(reply, parsed);
    return executeListTodos(ctx, parsed);
  });

  app.get('/api/todos/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const { id } = request.params;
    if (!TODO_ID.test(id)) return sendProblem(reply, validationProblem(request.requestId, 'todo: id must match TD-<ULID>'));
    const todo = await loadTodo(ctx, id);
    if (!todo) return sendProblem(reply, notFoundProblem(request.requestId, `todo: no to-do with id ${id}`));
    return { todo };
  });

  app.post('/api/todos', async (request: FastifyRequest, reply: FastifyReply) => {
    const parsed = parseCreateTodoArgs(request.body, request.requestId);
    if (isProblemDetails(parsed)) return sendProblem(reply, parsed);
    const res = await executeCreateTodo(ctx, request.requestId, parsed, actingHumanProvenance());
    if (isProblemDetails(res)) return sendProblem(reply, res);
    reply.code(201);
    return res;
  });

  app.patch('/api/todos/:id', async (request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) => {
    const body = request.body && typeof request.body === 'object' ? (request.body as Record<string, unknown>) : {};
    const parsed = parseUpdateTodoArgs({ ...body, id: request.params.id }, request.requestId);
    if (isProblemDetails(parsed)) return sendProblem(reply, parsed);
    const res = await executeUpdateTodo(ctx, request.requestId, parsed, actingHumanProvenance());
    if (isProblemDetails(res)) return sendProblem(reply, res);
    return res;
  });
}
