---
name: be-feature
description: "Add or change a feature in the Veriqa NestJS API — new module, endpoint, DTO, service method, repository query, guard/role rule or error code — following this repo's Controller → Service → Repository layering, response envelope, error factory and e2e conventions. Use whenever the user asks for a new API, field, rule or behaviour in Veriqa-BE (e.g. 'thêm API', 'thêm endpoint', 'thêm field', 'làm tính năng phase 1')."
---

# Add a feature to Veriqa BE

Work in this order; each step names the file pattern to copy. The `projects` module is the reference
implementation (`src/modules/projects/`) — open the matching file there before writing a new one.

## 0. Frame it (BA)

Write down: the user story, roles allowed (owner/admin/member/viewer/public), request/response shape, business rules,
error cases with their codes, and which FE screen will call it. If the schema must change, do **be-db-migration** first.

## 1. Repository — `repositories/<name>.repository.ts`

```ts
@Injectable()
export class ThingsRepository {
  constructor(@InjectDb() private readonly db: Database) {}
  async findById(id: string, db: Executor = this.db) {
    const [row] = await db.select().from(things).where(eq(things.id, id)).limit(1);
    return row;
  }
}
```
- Only place with Drizzle. Import tables from `../../db/schema` (generated).
- Every method ends with `db: Executor = this.db` so services can pass a transaction.
- Return only the columns clients may see (see `ProjectsRepository.view()`); never password/token hashes.
- Lists: filter by workspace/project first, one query with joins (no N+1), stable `orderBy`.

## 2. Errors — `<feature>.errors.ts`

```ts
export const ThingErrors = {
  notFound: () => new AppException(HttpStatus.NOT_FOUND, 'THING_NOT_FOUND', 'Thing not found.'),
};
```
- `SCREAMING_SNAKE` code, unique across the app; user-facing English message; extras (e.g. `retryAfter`) as 4th arg → `error.details`.

## 3. Service — `services/<name>.service.ts`

- Business rules + orchestration; throws from the errors factory.
- Several writes → `await this.uow.run(async (tx) => { await repoA.x(…, tx); await repoB.y(…, tx); })`.
- Receives `Membership` (from the guard) when the rule depends on the caller's role; use `Roles.atLeast/outranks` from `workspaces/roles.ts`.
- Need another module's logic? Import its module and inject its **exported** service (add it to `exports` there); never its repository.

## 4. DTOs — `dto/<feature>.dto.ts`

- class-validator + `@ApiProperty`/`@ApiPropertyOptional` with `example`.
- Trim strings (`@Transform(trim)`), normalise emails/keys, bound every length/array size.
- `Update…Dto extends PartialType(Create…Dto)`; query params get their own class (`ListProjectsQuery`).
- Custom messages for rules the FE shows to users (they arrive in `error.details[field]`).

## 5. Controller — `controllers/<name>.controller.ts` (guards in `guards/<name>.guard.ts`)

```ts
@ApiTags('things') @ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@UseGuards(WorkspaceRoleGuard)                 // or ProjectAccessGuard for /projects/:projectId/...
@Controller('workspaces/:workspaceId/things')
export class ThingsController {
  constructor(private readonly things: ThingsService) {}
  @Post() @RequireRole('member')
  @ApiOperation({ summary: 'Create a thing (member+)' })
  @ApiResponse({ status: 409, description: 'THING_TAKEN' })
  create(@CurrentMembership() m: Membership, @Body() dto: CreateThingDto) { return this.things.create(m, dto); }
}
```
- One service call per handler; return plain data (the interceptor wraps it in `{ success, data }`).
- `@HttpCode(HttpStatus.OK)` for non-creating POSTs; `@HttpCode(HttpStatus.NO_CONTENT)` + no return for deletes.
- Public routes: `@Public()` (+ `@Throttle` like `Strict()` in `auth.controller.ts` for credential-like endpoints).
- Cookies only via `SessionCookie` (`@Res({ passthrough: true })`).
- Pagination: return `new WithMeta(items, { page, pageSize, total })` from `common/http/api-response`.

## 6. Module wiring

`<feature>.module.ts` with controllers/providers (repository, service, guards it uses) and `imports` for modules whose
exported services it needs (`WorkspacesModule` for guards/access). Add the module to `AppModule.imports`.

## 7. Tests — `test/<feature>.e2e-spec.ts`

Use `createTestApp()`; `signUp()` for users; cover the matrix in **qa-testing-be** (happy path + DB effect, validation
EP/BVA, 401, role decision table, IDOR → 404, state transitions, error paths). If you add tables, add them to the
`TRUNCATE` in `test/test-app.ts` (and `scripts/seed.ts` if seeded).

## 8. Finish

1. `npx tsc --noEmit -p tsconfig.json` · `npx eslint "{src,test}/**/*.ts" --fix` · `npm run test:e2e`.
2. **be-fe-sync**: update `D:\Veriqa\Veriqa-FE\lib\api\<module>.api.ts` (+ screens) for new/changed routes and error codes.
3. README API table + `MEMORY.md` if a decision or open item changed.
4. **qa-testing-be** report.
