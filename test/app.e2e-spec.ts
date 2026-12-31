import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../src/prisma/prisma.service';

describe('TermTem API (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let workerToken: string;
  let sharedAdminToken: string;
  let sharedGuardianToken: string;
  let sharedVolunteerToken: string;
  let sharedDistrictToken: string;
  let createdBeneficiaryId: string | null = null;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalFilters(new AllExceptionsFilter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (createdBeneficiaryId) {
      await prisma.beneficiary
        .delete({ where: { id: createdBeneficiaryId } })
        .catch(() => undefined);
    }
    await app.close();
  });

  it('GET /api/v1/health returns ok', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    expect(res.body).toEqual({ status: 'ok', service: 'term-tem-api' });
  });

  it('GET /api/v1/dashboard/summary rejects unauthenticated requests', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .expect(401);
  });

  it('POST /api/v1/auth/login authenticates seeded case worker without leaking passwordHash', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'worker@termtem.local', password: 'TermTem@2026' })
      .expect(201);

    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.user.email).toBe('worker@termtem.local');
    expect(res.body.user.passwordHash).toBeUndefined();
    workerToken = res.body.accessToken;
  });

  it('GET /api/v1/users enforces ADMIN RBAC and returns 403 for CASE_WORKER', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(403);
  });

  it('GET /api/v1/dashboard/summary returns 4-dimension averages', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(200);

    expect(res.body.totals.beneficiaries).toBeGreaterThanOrEqual(4);
    expect(res.body.dimensionAverages).toEqual(
      expect.objectContaining({
        education: expect.any(Number),
        social: expect.any(Number),
        livelihood: expect.any(Number),
        health: expect.any(Number),
      }),
    );
  });

  it('POST /api/v1/beneficiaries masks nationalId and recalculates risk on assessment', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({
        fullName: 'เด็กชายทดสอบ ระบบเติมเต็ม',
        nickname: 'น้องทดสอบ',
        birthDate: '2016-06-01',
        nationalId: '1100800999123',
        areaCode: 'UBN-01',
        district: 'เมืองอุบลราชธานี',
        province: 'อุบลราชธานี',
        guardianName: 'นางทดสอบ ใจดี',
        guardianPhone: '080-000-0000',
      })
      .expect(201);

    createdBeneficiaryId = createRes.body.id;
    expect(createRes.body.nationalIdMask).toBe('X-XXXX-XXXXX-12-3');

    const assessRes = await request(app.getHttpServer())
      .post(`/api/v1/beneficiaries/${createdBeneficiaryId}/assessments`)
      .set('Authorization', `Bearer ${workerToken}`)
      .send({
        educationScore: 80,
        socialScore: 75,
        livelihoodScore: 22,
        healthScore: 85,
        summaryNote: 'ทดสอบการคำนวณความเสี่ยงระดับวิกฤต',
      })
      .expect(201);

    expect(assessRes.body.overallRisk).toBe('CRITICAL');
  });

  it('System 1 (GUARDIAN) only sees own linked family cases and can submit JOS feedback', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'guardian@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const guardianToken = loginRes.body.accessToken;
    sharedGuardianToken = guardianToken;

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${guardianToken}`)
      .expect(200);
    expect(listRes.body.length).toBe(1);
    expect(listRes.body[0].caseCode).toBe('TT-2569-0001');

    const portalRes = await request(app.getHttpServer())
      .get('/api/v1/family/my-cases')
      .set('Authorization', `Bearer ${guardianToken}`)
      .expect(200);
    expect(portalRes.body.cases.length).toBe(1);
    expect(portalRes.body.literacyAndNews.length).toBeGreaterThanOrEqual(1);
  });

  it('System 2 (VOLUNTEER) accesses network coordination & service escort tasks', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'volunteer@termtem.local', password: 'TermTem@2026' })
      .expect(201);

    const tasksRes = await request(app.getHttpServer())
      .get('/api/v1/network/tasks')
      .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
      .expect(200);
    sharedVolunteerToken = loginRes.body.accessToken;
    expect(Array.isArray(tasksRes.body.coordinations)).toBe(true);
    expect(Array.isArray(tasksRes.body.escorts)).toBe(true);
  });

  it('System 4 (LOCAL_EXECUTIVE) gets anonymized district analytics and is blocked from child PII (PDPA)', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'district@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const districtToken = loginRes.body.accessToken;
    sharedDistrictToken = districtToken;

    // PDPA boundary: LOCAL_EXECUTIVE cannot read individual beneficiary PII list
    await request(app.getHttpServer())
      .get('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${districtToken}`)
      .expect(403);

    const overviewRes = await request(app.getHttpServer())
      .get('/api/v1/district/overview')
      .set('Authorization', `Bearer ${districtToken}`)
      .expect(200);
    expect(overviewRes.body.areaBreakdown.length).toBeGreaterThanOrEqual(1);
  });

  it('System 5 (PROVINCIAL_COMMITTEE) gets province policy & emergency budget overview and is blocked from child PII', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'province@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const provinceToken = loginRes.body.accessToken;

    // PDPA boundary
    await request(app.getHttpServer())
      .get('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${provinceToken}`)
      .expect(403);

    const overviewRes = await request(app.getHttpServer())
      .get('/api/v1/province/overview')
      .set('Authorization', `Bearer ${provinceToken}`)
      .expect(200);
    expect(overviewRes.body.districtComparison.length).toBeGreaterThanOrEqual(1);
    expect(overviewRes.body.budgets.length).toBeGreaterThanOrEqual(1);

    // P0 Security: PROVINCIAL_COMMITTEE is blocked from /dashboard/summary (contains child names)
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${provinceToken}`)
      .expect(403);
  });

  it('P0 Security: closes IDOR on care-plans & assessments and enforces PENDING approval for staff', async () => {
    const guardianLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'guardian@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const guardianToken = guardianLogin.body.accessToken;

    // 1. Guardian blocked from /dashboard/summary (contains other children's urgent cases)
    await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${guardianToken}`)
      .expect(403);

    // 2. Guardian calling /care-plans only receives plans linked to own child (TT-2569-0001)
    const plansRes = await request(app.getHttpServer())
      .get('/api/v1/care-plans')
      .set('Authorization', `Bearer ${guardianToken}`)
      .expect(200);
    expect(plansRes.body.every((p: { beneficiary: { caseCode: string } }) => p.beneficiary.caseCode === 'TT-2569-0001')).toBe(true);

    // 3. Guardian cannot read assessments of another family's case (TT-2569-0002)
    const otherCase = await prisma.beneficiary.findUnique({
      where: { caseCode: 'TT-2569-0002' },
    });
    if (otherCase) {
      await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${otherCase.id}/assessments`)
        .set('Authorization', `Bearer ${guardianToken}`)
        .expect(403);
    }

    // 4. Volunteer only sees cases within own areaCode (UBN-01)
    const volunteerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'volunteer@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const volunteerCases = await request(app.getHttpServer())
      .get('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${volunteerLogin.body.accessToken}`)
      .expect(200);
    expect(volunteerCases.body.every((c: { areaCode: string }) => c.areaCode === 'UBN-01')).toBe(true);

    // Volunteer /network/tasks and /dashboard/summary also stay strictly within UBN-01 (prevents 403 clicks)
    const volunteerTasks = await request(app.getHttpServer())
      .get('/api/v1/network/tasks')
      .set('Authorization', `Bearer ${volunteerLogin.body.accessToken}`)
      .expect(200);
    expect(volunteerTasks.body.cases.every((c: { areaCode: string }) => c.areaCode === 'UBN-01')).toBe(true);

    const volunteerDash = await request(app.getHttpServer())
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${volunteerLogin.body.accessToken}`)
      .expect(200);
    expect(volunteerDash.body.totals.beneficiaries).toBe(volunteerCases.body.length);

    // 5. Admin can inspect Audit Logs (non-admin gets 403)
    await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const auditRes = await request(app.getHttpServer())
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${adminLogin.body.accessToken}`)
      .expect(200);
    expect(auditRes.body.length).toBeGreaterThanOrEqual(1);

    // 6. JOS Assignees endpoint & task handover (ownerId + dueDate + progressNote)
    const assigneesRes = await request(app.getHttpServer())
      .get('/api/v1/users/assignees')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(200);
    expect(assigneesRes.body.length).toBeGreaterThanOrEqual(2);
    const volunteerUser = assigneesRes.body.find(
      (u: { role: string }) => u.role === 'VOLUNTEER',
    );
    expect(volunteerUser).toBeTruthy();

    const firstPlanRes = await request(app.getHttpServer())
      .get('/api/v1/care-plans')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(200);
    const sampleItem = firstPlanRes.body[0]?.items[0];
    if (sampleItem && volunteerUser) {
      const prevOwnerId = sampleItem.owner?.id;
      const handoverRes = await request(app.getHttpServer())
        .patch(`/api/v1/care-plan-items/${sampleItem.id}`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          ownerId: volunteerUser.id,
          progressNote: 'ส่งต่อให้ อสม. ติดตามเอกสารร่วมกับครอบครัว',
        })
        .expect(200);
      expect(handoverRes.body.owner?.id).toBe(volunteerUser.id);
      // Restore original owner so seeded state remains clean
      if (prevOwnerId) {
        await request(app.getHttpServer())
          .patch(`/api/v1/care-plan-items/${sampleItem.id}`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ ownerId: prevOwnerId })
          .expect(200);
      }
    }
  });

  it('QA Regression (BUG-001 to BUG-004): blocks VOLUNTEER cross-area IDOR across all endpoints', async () => {
    const volunteerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'volunteer@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const volunteerToken = volunteerLogin.body.accessToken;

    // BUG-001: ?areaCode=UBN-03 must NOT override VOLUNTEER's own areaCode (UBN-01)
    const queryBypassRes = await request(app.getHttpServer())
      .get('/api/v1/beneficiaries?areaCode=UBN-03')
      .set('Authorization', `Bearer ${volunteerToken}`)
      .expect(200);
    expect(
      queryBypassRes.body.every((c: { areaCode: string }) => c.areaCode === 'UBN-01'),
    ).toBe(true);

    const outOfAreaCase = await prisma.beneficiary.findFirst({
      where: { areaCode: { not: 'UBN-01' } },
      include: { carePlans: { include: { items: true } } },
    });
    expect(outOfAreaCase).toBeTruthy();

    if (outOfAreaCase) {
      // BUG-002: Out-of-area assessment creation must be 403
      await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${outOfAreaCase.id}/assessments`)
        .set('Authorization', `Bearer ${volunteerToken}`)
        .send({
          educationScore: 50,
          socialScore: 50,
          livelihoodScore: 50,
          healthScore: 50,
        })
        .expect(403);

      // BUG-003: Out-of-area coordination creation must be 403
      await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${outOfAreaCase.id}/coordinations`)
        .set('Authorization', `Bearer ${volunteerToken}`)
        .send({ channel: 'HOME_VISIT', note: 'ทดสอบข้ามพื้นที่' })
        .expect(403);

      // BUG-004: Out-of-area care plan item update & escort creation must be 403
      const outItem = outOfAreaCase.carePlans[0]?.items[0];
      if (outItem) {
        await request(app.getHttpServer())
          .patch(`/api/v1/care-plan-items/${outItem.id}`)
          .set('Authorization', `Bearer ${volunteerToken}`)
          .send({ status: 'IN_PROGRESS' })
          .expect(403);

        await request(app.getHttpServer())
          .post(`/api/v1/care-plan-items/${outItem.id}/escorts`)
          .set('Authorization', `Bearer ${volunteerToken}`)
          .send({
            servicePlace: 'รพ.สต. ทดสอบ',
            scheduledAt: '2026-12-25T09:00:00Z',
          })
          .expect(403);
      }
    }
  });

  it('QA Regression (BUG-005 & BUG-006): enforces LOCAL_EXECUTIVE district scoping & accurate dimensionProgress', async () => {
    const districtLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'district@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const districtToken = districtLogin.body.accessToken;
    const ownDistrict = districtLogin.body.user.district;

    const areasRes = await request(app.getHttpServer())
      .get('/api/v1/district/areas')
      .set('Authorization', `Bearer ${districtToken}`)
      .expect(200);
    expect(
      areasRes.body.every((a: { district: string }) => a.district === ownDistrict),
    ).toBe(true);

    // Cross-district area creation must be 403
    await request(app.getHttpServer())
      .post('/api/v1/district/areas')
      .set('Authorization', `Bearer ${districtToken}`)
      .send({
        areaCode: 'WRN-99',
        subdistrict: 'แสนสุข',
        district: 'วารินชำราบ',
        province: 'อุบลราชธานี',
      })
      .expect(403);

    const otherDistrictArea = await prisma.protectionArea.findFirst({
      where: { district: { not: ownDistrict } },
    });
    if (otherDistrictArea) {
      await request(app.getHttpServer())
        .patch(`/api/v1/district/areas/${otherDistrictArea.id}`)
        .set('Authorization', `Bearer ${districtToken}`)
        .send({ status: 'EXPANDED' })
        .expect(403);
    }

    // BUG-006: dimensionProgress must match only ownDistrict items
    const expectedItems = await prisma.carePlanItem.count({
      where: { carePlan: { beneficiary: { district: ownDistrict } } },
    });
    const overviewRes = await request(app.getHttpServer())
      .get('/api/v1/district/overview')
      .set('Authorization', `Bearer ${districtToken}`)
      .expect(200);
    const totalFromOverview = (
      overviewRes.body.dimensionProgress as Array<{ total: number }>
    ).reduce((acc, d) => acc + d.total, 0);
    expect(totalFromOverview).toBe(expectedItems);
  });

  it('QA Regression (BUG-008, BUG-009, BUG-013, BUG-014, BUG-015, BUG-017): concurrency, budgets, validation, drafts, self-suspend & login enumeration', async () => {
    // BUG-008: 3 concurrent beneficiary creations succeed with unique caseCodes
    const concurrentIds: string[] = [];
    const responses = await Promise.all(
      [1, 2, 3].map((idx) =>
        request(app.getHttpServer())
          .post('/api/v1/beneficiaries')
          .set('Authorization', `Bearer ${workerToken}`)
          .send({
            fullName: `เด็กทดสอบพร้อมกัน ${idx}`,
            birthDate: '2017-03-10',
            nationalId: `110080011100${idx}`,
            areaCode: 'UBN-01',
            district: 'เมืองอุบลราชธานี',
            province: 'อุบลราชธานี',
            guardianName: 'ผู้ปกครองทดสอบ',
            guardianPhone: '081-111-1111',
          }),
      ),
    );
    try {
      expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
      const codes = new Set(responses.map((r) => r.body.caseCode));
      expect(codes.size).toBe(3);
      for (const r of responses) {
        if (r.body?.id) concurrentIds.push(r.body.id);
      }
    } finally {
      if (concurrentIds.length > 0) {
        await prisma.beneficiary.deleteMany({
          where: { id: { in: concurrentIds } },
        });
      }
    }

    // BUG-013: whitespace-only strings and future birthDate rejected with 400
    await request(app.getHttpServer())
      .post('/api/v1/beneficiaries')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({
        fullName: '     ',
        birthDate: '2099-12-31',
        nationalId: '    ',
        areaCode: 'UBN-01',
        district: '   ',
        province: 'อุบลราชธานี',
        guardianName: '   ',
        guardianPhone: '   ',
      })
      .expect(400);

    // BUG-009: budget over-disbursement rejected with 400
    const provinceLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'province@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const sampleBudget = await prisma.emergencyBudget.findFirst();
    if (sampleBudget) {
      await request(app.getHttpServer())
        .patch(`/api/v1/province/budgets/${sampleBudget.id}`)
        .set('Authorization', `Bearer ${provinceLogin.body.accessToken}`)
        .send({ disbursedAmount: sampleBudget.allocatedAmount + 1 })
        .expect(400);
    }

    // BUG-014: non-existent ownerId -> 400; invalid audit limit -> 200
    const sampleItem = await prisma.carePlanItem.findFirst();
    if (sampleItem) {
      await request(app.getHttpServer())
        .patch(`/api/v1/care-plan-items/${sampleItem.id}`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ ownerId: 'non-existent-user-id-999' })
        .expect(400);
    }

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const adminToken = adminLogin.body.accessToken;
    const adminId = adminLogin.body.user.id;

    await request(app.getHttpServer())
      .get('/api/v1/audit-logs?limit=abc')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // BUG-015: ADMIN cannot self-suspend
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${adminId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(400);

    // BUG-015: draft news (published: false) hidden from GUARDIAN on GET /news
    const draftNewsRes = await request(app.getHttpServer())
      .post('/api/v1/news')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'ข่าวร่างทดสอบเฉพาะผู้บริหาร',
        content: 'เนื้อหาร่างที่ยังไม่เผยแพร่สู่ผู้ปกครอง',
        published: false,
      })
      .expect(201);
    try {
      const guardianLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'guardian@termtem.local', password: 'TermTem@2026' })
        .expect(201);
      const guardianNewsRes = await request(app.getHttpServer())
        .get('/api/v1/news')
        .set('Authorization', `Bearer ${guardianLogin.body.accessToken}`)
        .expect(200);
      expect(
        guardianNewsRes.body.some(
          (n: { id: string }) => n.id === draftNewsRes.body.id,
        ),
      ).toBe(false);
    } finally {
      await prisma.protectionNews
        .delete({ where: { id: draftNewsRes.body.id } })
        .catch(() => undefined);
    }

    // BUG-017: PENDING user with wrong password returns generic invalid-credentials message
    const pendingEmail = `qa.pending.${Date.now()}@termtem.local`;
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: pendingEmail,
        password: 'ValidPassword@123',
        fullName: 'ผู้ทดสอบรออนุมัติ',
        role: 'VOLUNTEER',
      })
      .expect(201);
    try {
      const wrongPassRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: pendingEmail, password: 'WrongPassword@999' })
        .expect(401);
      expect(wrongPassRes.body.message).toBe('อีเมลหรือรหัสผ่านไม่ถูกต้อง');

      const rightPassRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: pendingEmail, password: 'ValidPassword@123' })
        .expect(401);
      expect(rightPassRes.body.message).toContain('รอการอนุมัติ');
    } finally {
      if (regRes.body?.user?.id) {
        await prisma.auditLog
          .deleteMany({ where: { actorId: regRes.body.user.id } })
          .catch(() => undefined);
        await prisma.user
          .delete({ where: { id: regRes.body.user.id } })
          .catch(() => undefined);
      }
    }
  });

  it('Upgrades E2E: Server-side Pagination, Alert Notifications, and HttpOnly Refresh Token Rotation + Reuse Detection', async () => {
    // 1. Server-side Pagination on /beneficiaries and /care-plans
    const pagedCases = await request(app.getHttpServer())
      .get('/api/v1/beneficiaries?page=1&pageSize=2')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(200);
    expect(Array.isArray(pagedCases.body.items)).toBe(true);
    expect(pagedCases.body.items.length).toBeLessThanOrEqual(2);
    expect(pagedCases.body.meta).toEqual(
      expect.objectContaining({
        page: 1,
        pageSize: 2,
        total: expect.any(Number),
        totalPages: expect.any(Number),
      }),
    );

    const pagedPlans = await request(app.getHttpServer())
      .get('/api/v1/care-plans?page=1&pageSize=2')
      .set('Authorization', `Bearer ${workerToken}`)
      .expect(200);
    expect(Array.isArray(pagedPlans.body.items)).toBe(true);
    expect(pagedPlans.body.meta.page).toBe(1);

    // 2. Real-time Alert Notifications on EMERGENCY constraint -> PROVINCIAL_COMMITTEE receives notification
    const emergencyRes = await request(app.getHttpServer())
      .post('/api/v1/constraints')
      .set('Authorization', `Bearer ${workerToken}`)
      .send({
        areaCode: 'UBN-01',
        district: 'เมืองอุบลราชธานี',
        dimension: 'HEALTH',
        severity: 'EMERGENCY',
        title: 'ทดสอบแจ้งเตือนภาวะฉุกเฉิน E2E',
        description: 'ยืนยันการส่งแจ้งเตือนอัตโนมัติสู่คณะกรรมการจังหวัด',
      })
      .expect(201);

    try {
      const provLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'province@termtem.local', password: 'TermTem@2026' })
        .expect(201);
      const provToken = provLogin.body.accessToken;

      const notifRes = await request(app.getHttpServer())
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${provToken}`)
        .expect(200);
      const createdNotif = (
        notifRes.body.items as Array<{ id: string; type: string; message: string }>
      ).find(
        (n) =>
          n.type === 'EMERGENCY_CONSTRAINT' &&
          n.message.includes('ทดสอบแจ้งเตือนภาวะฉุกเฉิน E2E'),
      );
      expect(createdNotif).toBeTruthy();

      if (createdNotif) {
        await request(app.getHttpServer())
          .patch(`/api/v1/notifications/${createdNotif.id}/read`)
          .set('Authorization', `Bearer ${provToken}`)
          .expect(200);
      }

      await request(app.getHttpServer())
        .patch('/api/v1/notifications/read-all')
        .set('Authorization', `Bearer ${provToken}`)
        .expect(200);
    } finally {
      await prisma.policyConstraint
        .delete({ where: { id: emergencyRes.body.id } })
        .catch(() => undefined);
      await prisma.notification
        .deleteMany({
          where: { message: { contains: 'ทดสอบแจ้งเตือนภาวะฉุกเฉิน E2E' } },
        })
        .catch(() => undefined);
    }

    // 3. HttpOnly Refresh Token Rotation & Reuse Detection
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'worker@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const setCookies = loginRes.headers['set-cookie'] as unknown as string[] | undefined;
    expect(Array.isArray(setCookies)).toBe(true);
    const firstCookieHeader = setCookies?.find((c) =>
      c.startsWith('termtem_refresh_token='),
    );
    expect(firstCookieHeader).toBeTruthy();
    expect(firstCookieHeader).toContain('HttpOnly');
    const firstCookiePair = firstCookieHeader!.split(';')[0];

    // Rotate refresh token: first -> second
    const refreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookiePair)
      .expect(200);
    expect(refreshRes.body.accessToken).toBeTruthy();
    const rotatedCookies = refreshRes.headers['set-cookie'] as unknown as string[];
    const secondCookiePair = rotatedCookies
      .find((c) => c.startsWith('termtem_refresh_token='))!
      .split(';')[0];
    expect(secondCookiePair).not.toBe(firstCookiePair);

    // BUG-V2-002: A single staggered multi-tab retry with firstCookiePair within grace window returns 401
    // WITHOUT revoking Tab 1's freshly rotated secondCookiePair
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookiePair)
      .expect(401);

    // Tab 1's secondCookiePair remains valid and rotates cleanly to thirdCookiePair
    const thirdRefreshRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookiePair)
      .expect(200);
    const thirdCookies = thirdRefreshRes.headers['set-cookie'] as unknown as string[];
    const thirdCookiePair = thirdCookies
      .find((c) => c.startsWith('termtem_refresh_token='))!
      .split(';')[0];

    // Replaying old firstCookiePair AFTER child token rotated triggers full Reuse Detection (401)
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookiePair)
      .expect(401);

    // Because reuse detection revoked ALL sessions for that user, thirdCookiePair is also now rejected (401)
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', thirdCookiePair)
      .expect(401);

    // Logout clears cookie cleanly
    const logoutRes = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .expect(200);
    expect(logoutRes.body).toEqual({ ok: true });
  });

  it('System 1 -> System 2 Flow: GUARDIAN registers own child and VOLUNTEER in same areaCode immediately sees case & notification', async () => {
    const guardianEmail = `qa.parent.${Date.now()}@termtem.local`;
    const regGuardian = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: guardianEmail,
        password: 'ParentPass@123',
        fullName: 'ป้า ใจดี ทดสอบ',
        role: 'GUARDIAN',
        areaCode: 'UBN-01',
        district: 'เมืองอุบลราชธานี',
      })
      .expect(201);
    const parentToken = regGuardian.body.accessToken as string;
    const parentId = regGuardian.body.user.id as string;

    let createdChildId: string | null = null;
    try {
      const childRes = await request(app.getHttpServer())
        .post('/api/v1/family/cases')
        .set('Authorization', `Bearer ${parentToken}`)
        .send({
          fullName: 'เด็กหญิงสมใจ ใจดี',
          nickname: 'น้องสมใจ',
          birthDate: '2017-04-20',
          nationalId: '1349900777889',
          guardianPhone: '089-123-4567',
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          province: 'อุบลราชธานี',
          concernNote: 'ขอให้อาสาสมัครช่วยประสานทุนการศึกษา',
        })
        .expect(201);

      createdChildId = childRes.body.id;
      expect(childRes.body.guardianUserId).toBe(parentId);
      expect(childRes.body.nationalIdMask).toBe('X-XXXX-XXXXX-88-9');

      // Duplicate child registration by same guardian must be rejected with 409
      await request(app.getHttpServer())
        .post('/api/v1/family/cases')
        .set('Authorization', `Bearer ${parentToken}`)
        .send({
          fullName: 'เด็กหญิงสมใจ ใจดี',
          birthDate: '2017-04-20',
          nationalId: '1349900777889',
          guardianPhone: '089-123-4567',
          areaCode: 'UBN-01',
        })
        .expect(409);

      // Public areas endpoint returns protection areas without auth
      const publicAreasRes = await request(app.getHttpServer())
        .get('/api/v1/areas/public')
        .expect(200);
      expect(Array.isArray(publicAreasRes.body)).toBe(true);
      expect(publicAreasRes.body.length).toBeGreaterThanOrEqual(1);
      expect(publicAreasRes.body[0]).toEqual(
        expect.objectContaining({
          areaCode: expect.any(String),
          subdistrict: expect.any(String),
          district: expect.any(String),
        }),
      );

      // Dashboard counts unassessed child in unassessedCases (NOT in riskCounts.MEDIUM)
      const dashRes = await request(app.getHttpServer())
        .get('/api/v1/dashboard/summary')
        .set('Authorization', `Bearer ${workerToken}`)
        .expect(200);
      expect(dashRes.body.totals.unassessedCases).toBeGreaterThanOrEqual(1);
      const sumRiskCounts =
        dashRes.body.riskCounts.LOW +
        dashRes.body.riskCounts.MEDIUM +
        dashRes.body.riskCounts.HIGH +
        dashRes.body.riskCounts.CRITICAL;
      expect(
        sumRiskCounts +
          dashRes.body.totals.unassessedCases +
          (dashRes.body.totals.closedCases ?? 0),
      ).toBe(dashRes.body.totals.beneficiaries);

      // Paginated dashboard urgent-cases endpoint returns items + meta
      const urgentPagedRes = await request(app.getHttpServer())
        .get('/api/v1/dashboard/urgent-cases')
        .query({ page: 1, pageSize: 5 })
        .set('Authorization', `Bearer ${workerToken}`)
        .expect(200);
      expect(Array.isArray(urgentPagedRes.body.items)).toBe(true);
      expect(urgentPagedRes.body.meta).toEqual(
        expect.objectContaining({
          page: 1,
          pageSize: 5,
          total: expect.any(Number),
          totalPages: expect.any(Number),
        }),
      );

      // Guardian sees own child in /family/my-cases
      const portalRes = await request(app.getHttpServer())
        .get('/api/v1/family/my-cases')
        .set('Authorization', `Bearer ${parentToken}`)
        .expect(200);
      expect(
        portalRes.body.cases.some((c: { id: string }) => c.id === createdChildId),
      ).toBe(true);

      // Volunteer in UBN-01 immediately sees child in /network/tasks and receives notification
      const volLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'volunteer@termtem.local', password: 'TermTem@2026' })
        .expect(201);
      const volToken = volLogin.body.accessToken as string;

      const netRes = await request(app.getHttpServer())
        .get('/api/v1/network/tasks')
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(
        netRes.body.cases.some((c: { id: string }) => c.id === createdChildId),
      ).toBe(true);

      // Server-side paginated pending-intake endpoint returns newly registered unassessed child
      const pendingIntakeRes = await request(app.getHttpServer())
        .get('/api/v1/network/pending-intake')
        .query({ q: 'สมใจ', page: 1, pageSize: 4 })
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(pendingIntakeRes.body.meta).toEqual(
        expect.objectContaining({ page: 1, pageSize: 4 }),
      );
      expect(
        pendingIntakeRes.body.items.some(
          (c: { id: string }) => c.id === createdChildId,
        ),
      ).toBe(true);

      const notifRes = await request(app.getHttpServer())
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(
        notifRes.body.items.some((n: { message: string }) =>
          n.message.includes('น้องสมใจ'),
        ),
      ).toBe(true);

      // Scalable 2-Pane Inbox: child appears in WAITING_REPLY with search
      const waitingRes = await request(app.getHttpServer())
        .get('/api/v1/network/conversations')
        .query({ filter: 'WAITING_REPLY', q: 'สมใจ', page: 1, pageSize: 10 })
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(waitingRes.body.waitingCount).toBeGreaterThanOrEqual(1);
      expect(waitingRes.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            beneficiaryId: createdChildId,
            waitingForReply: true,
            assessed: false,
          }),
        ]),
      );

      // Per-case chat history returns guardian initial note
      const threadBefore = await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${createdChildId}/coordinations`)
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(threadBefore.body.totalMessages).toBe(1);
      expect(threadBefore.body.messages[0].note).toContain('ทุนการศึกษา');

      // Volunteer replies -> case leaves WAITING_REPLY and thread now has 2 messages
      await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${createdChildId}/coordinations`)
        .set('Authorization', `Bearer ${volToken}`)
        .send({ channel: 'PHONE', note: 'รับเรื่องแล้วครับ จะติดต่อกลับพรุ่งนี้' })
        .expect(201);

      // Guardian receives unread notification alert for volunteer reply
      const guardianNotifRes = await request(app.getHttpServer())
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${parentToken}`)
        .expect(200);
      expect(guardianNotifRes.body.unreadCount).toBeGreaterThanOrEqual(1);
      expect(guardianNotifRes.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            isRead: false,
            linkPath: '/portal/family',
            message: expect.stringContaining('รับเรื่องแล้วครับ จะติดต่อกลับพรุ่งนี้'),
          }),
        ]),
      );

      const waitingAfter = await request(app.getHttpServer())
        .get('/api/v1/network/conversations')
        .query({ filter: 'WAITING_REPLY', q: 'สมใจ' })
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(
        waitingAfter.body.items.some(
          (i: { beneficiaryId: string }) => i.beneficiaryId === createdChildId,
        ),
      ).toBe(false);

      const threadAfter = await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${createdChildId}/coordinations`)
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(threadAfter.body.totalMessages).toBe(2);

      // PDPA cross-area check: VOLUNTEER (UBN-01) cannot read UBN-02 chat history
      const otherAreaCase = await prisma.beneficiary.findFirst({
        where: { areaCode: 'UBN-02' },
        select: { id: true },
      });
      if (otherAreaCase) {
        await request(app.getHttpServer())
          .get(`/api/v1/beneficiaries/${otherAreaCase.id}/coordinations`)
          .set('Authorization', `Bearer ${volToken}`)
          .expect(403);
      }
    } finally {
      if (createdChildId) {
        await prisma.beneficiary
          .delete({ where: { id: createdChildId } })
          .catch(() => undefined);
      }
      await prisma.notification
        .deleteMany({ where: { message: { contains: 'น้องสมใจ' } } })
        .catch(() => undefined);
      await prisma.auditLog
        .deleteMany({ where: { actorId: parentId } })
        .catch(() => undefined);
      await prisma.user
        .delete({ where: { id: parentId } })
        .catch(() => undefined);
    }
  });

  it('BA Regression (BUG-BA-001 to BUG-BA-012 & BA-Q6): closed-case guards, unassessed filter, invariant JOS summary, budget & escalation alerts, district news boundary, optional NID, escort past-date guard, area->district sync', async () => {
    const [adminRes, districtRes, provRes, volRes, guardianRes] =
      await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'admin@termtem.local', password: 'TermTem@2026' })
          .expect(201),
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'district@termtem.local', password: 'TermTem@2026' })
          .expect(201),
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'province@termtem.local', password: 'TermTem@2026' })
          .expect(201),
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'volunteer@termtem.local', password: 'TermTem@2026' })
          .expect(201),
        request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .send({ email: 'guardian@termtem.local', password: 'TermTem@2026' })
          .expect(201),
      ]);

    const adminToken = adminRes.body.accessToken as string;
    sharedAdminToken = adminToken;
    const districtToken = districtRes.body.accessToken as string;
    const provToken = provRes.body.accessToken as string;
    const volToken = volRes.body.accessToken as string;
    const guardianToken = guardianRes.body.accessToken as string;
    const guardianUserId = guardianRes.body.user.id as string;

    let createdNoNidChildId: string | null = null;
    let createdConstraintId: string | null = null;

    const critCase = await prisma.beneficiary.findFirst({
      where: { caseCode: 'TT-2569-0001' },
      include: { carePlans: { include: { items: true } } },
    });
    const budget = await prisma.emergencyBudget.findFirst({
      where: { disbursedAmount: { gt: 0 } },
    });
    const volUser = await prisma.user.findUnique({
      where: { email: 'volunteer@termtem.local' },
      select: { id: true, areaCode: true, district: true },
    });

    try {
      // BUG-BA-009: Guardian registers child WITHOUT nationalId -> 201 + 'ไม่ระบุ'
      const noNidRes = await request(app.getHttpServer())
        .post('/api/v1/family/cases')
        .set('Authorization', `Bearer ${guardianToken}`)
        .send({
          fullName: `เด็กไร้บัตร ทดสอบBA ${Date.now()}`,
          nickname: 'น้องไร้บัตร',
          birthDate: '2019-06-15',
          guardianPhone: '089-777-8888',
          areaCode: 'UBN-01',
        })
        .expect(201);
      createdNoNidChildId = noNidRes.body.id as string;
      expect(noNidRes.body.nationalIdMask).toBe('ไม่ระบุ');

      // BUG-BA-002: riskLevel=UNASSESSED returns unassessed child; riskLevel=MEDIUM excludes it
      const [unassessedList, mediumList] = await Promise.all([
        request(app.getHttpServer())
          .get('/api/v1/beneficiaries?riskLevel=UNASSESSED')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
        request(app.getHttpServer())
          .get('/api/v1/beneficiaries?riskLevel=MEDIUM')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
      ]);
      expect(
        (unassessedList.body as Array<{ id: string }>).some(
          (c) => c.id === createdNoNidChildId,
        ),
      ).toBe(true);
      expect(
        (mediumList.body as Array<{ id: string }>).some(
          (c) => c.id === createdNoNidChildId,
        ),
      ).toBe(false);

      // BUG-BA-003: Paginated /care-plans returns invariant server-side summary regardless of status filter/pageSize
      const [allSummaryRes, doneFilteredRes] = await Promise.all([
        request(app.getHttpServer())
          .get('/api/v1/care-plans?page=1&pageSize=1')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
        request(app.getHttpServer())
          .get('/api/v1/care-plans?page=1&pageSize=1&status=DONE')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200),
      ]);
      expect(allSummaryRes.body.summary).toEqual(
        expect.objectContaining({
          total: expect.any(Number),
          todo: expect.any(Number),
          inProgress: expect.any(Number),
          done: expect.any(Number),
          completionRate: expect.any(Number),
        }),
      );
      expect(doneFilteredRes.body.summary.total).toBe(
        allSummaryRes.body.summary.total,
      );
      expect(doneFilteredRes.body.summary.done).toBe(
        allSummaryRes.body.summary.done,
      );

      // BUG-BA-001 & BUG-BA-005: Closed case excluded from District urgent KPI + write-locked (400)
      if (critCase && critCase.status !== 'CLOSED') {
        const beforeDistrict = await request(app.getHttpServer())
          .get('/api/v1/district/overview')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        expect(typeof beforeDistrict.body.totals.newsCount).toBe('number');

        await request(app.getHttpServer())
          .patch(`/api/v1/beneficiaries/${critCase.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            status: 'CLOSED',
            closeReason: 'ทดสอบปิดเคส BA Regression',
            forceClose: true,
          })
          .expect(200);

        const afterDistrict = await request(app.getHttpServer())
          .get('/api/v1/district/overview')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        expect(afterDistrict.body.totals.urgentCases).toBe(
          beforeDistrict.body.totals.urgentCases - 1,
        );

        // BUG-BA-005: Reject assessment, care plan creation, and item update on CLOSED case
        await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${critCase.id}/assessments`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            educationScore: 70,
            socialScore: 70,
            livelihoodScore: 70,
            healthScore: 70,
          })
          .expect(400);

        await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${critCase.id}/care-plans`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            fiscalYear: 2570,
            title: 'แผนทดสอบเคสปิดแล้ว',
            items: [{ dimension: 'EDUCATION', goalTitle: 'ทดสอบเคสปิดแล้ว' }],
          })
          .expect(400);

        const closedPlanItem = critCase.carePlans[0]?.items[0];
        if (closedPlanItem) {
          await request(app.getHttpServer())
            .patch(`/api/v1/care-plan-items/${closedPlanItem.id}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ status: 'DONE' })
            .expect(400);
        }

        // Restore status immediately for remaining checks
        await prisma.beneficiary.update({
          where: { id: critCase.id },
          data: { status: critCase.status, closeReason: null, closedAt: null },
        });
      }

      // BA-Q6: Reject assigning a GUARDIAN user as CarePlanItem ownerId
      if (critCase) {
        await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${critCase.id}/care-plans`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            fiscalYear: 2570,
            title: 'ทดสอบมอบหมายเจ้าของงานผิดสิทธิ์',
            items: [
              {
                dimension: 'EDUCATION',
                goalTitle: 'ทดสอบ ownerId เป็นผู้ปกครอง',
                ownerId: guardianUserId,
              },
            ],
          })
          .expect(400);
      }

      // BUG-BA-008: LOCAL_EXECUTIVE (เมืองอุบลราชธานี) cannot post news for another district
      await request(app.getHttpServer())
        .post('/api/v1/news')
        .set('Authorization', `Bearer ${districtToken}`)
        .send({
          district: 'วารินชำราบ',
          category: 'NEWS',
          title: 'ทดสอบข่าวข้ามอำเภอ BA-008',
          content: 'เนื้อหาทดสอบการป้องกันการประกาศข่าวข้ามอำเภอ',
        })
        .expect(403);

      // BUG-BA-004 & BUG-BA-006: Budget disbursement cannot decrease & sends notification on increase
      if (budget && budget.allocatedAmount > budget.disbursedAmount) {
        await request(app.getHttpServer())
          .patch(`/api/v1/province/budgets/${budget.id}`)
          .set('Authorization', `Bearer ${provToken}`)
          .send({ disbursedAmount: Math.max(0, budget.disbursedAmount - 100) })
          .expect(400);

        await request(app.getHttpServer())
          .patch(`/api/v1/province/budgets/${budget.id}`)
          .set('Authorization', `Bearer ${provToken}`)
          .send({ disbursedAmount: budget.disbursedAmount + 1 })
          .expect(200);

        const budgetNotif = await prisma.notification.findFirst({
          where: { message: { contains: budget.title } },
          orderBy: { createdAt: 'desc' },
        });
        expect(budgetNotif).toBeTruthy();
      }

      // BUG-BA-006: Escalating constraint to PROVINCE notifies PROVINCIAL_COMMITTEE
      const newConstraint = await request(app.getHttpServer())
        .post('/api/v1/constraints')
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          dimension: 'EDUCATION',
          severity: 'MEDIUM',
          title: 'ทดสอบส่งต่อข้อจำกัด BA-006',
          description: 'ตรวจสอบการแจ้งเตือนคณะกรรมการจังหวัดเมื่อส่งต่อระดับจังหวัด',
        })
        .expect(201);
      createdConstraintId = newConstraint.body.id as string;

      await request(app.getHttpServer())
        .patch(`/api/v1/constraints/${createdConstraintId}`)
        .set('Authorization', `Bearer ${districtToken}`)
        .send({ level: 'PROVINCE' })
        .expect(200);

      const provNotifRes = await request(app.getHttpServer())
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${provToken}`)
        .expect(200);
      expect(
        (provNotifRes.body.items as Array<{ message: string }>).some((n) =>
          n.message.includes('ทดสอบส่งต่อข้อจำกัด BA-006'),
        ),
      ).toBe(true);

      // BUG-BA-011: Reject past escort scheduledAt
      const openItem = await prisma.carePlanItem.findFirst({
        where: { carePlan: { beneficiary: { areaCode: 'UBN-01' } } },
        select: { id: true },
      });
      if (openItem) {
        await request(app.getHttpServer())
          .post(`/api/v1/care-plan-items/${openItem.id}/escorts`)
          .set('Authorization', `Bearer ${volToken}`)
          .send({
            servicePlace: 'รพ.สต. ในเมือง',
            scheduledAt: '2020-01-01T09:00:00.000Z',
          })
          .expect(400);
      }

      // BUG-BA-012: Updating areaCode auto-syncs district from ProtectionArea
      if (volUser) {
        const updatedVol = await request(app.getHttpServer())
          .patch(`/api/v1/users/${volUser.id}/status`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ areaCode: 'UBN-02' })
          .expect(200);
        expect(updatedVol.body.areaCode).toBe('UBN-02');
        expect(updatedVol.body.district).toBe('วารินชำราบ');
      }
    } finally {
      if (critCase) {
        await prisma.beneficiary
          .update({
            where: { id: critCase.id },
            data: { status: critCase.status },
          })
          .catch(() => undefined);
      }
      if (budget) {
        await prisma.emergencyBudget
          .update({
            where: { id: budget.id },
            data: {
              disbursedAmount: budget.disbursedAmount,
              status: budget.status,
            },
          })
          .catch(() => undefined);
        await prisma.notification
          .deleteMany({
            where: {
              title: { contains: 'เบิกจ่ายงบ' },
              message: { contains: budget.title },
            },
          })
          .catch(() => undefined);
      }
      if (volUser) {
        await prisma.user
          .update({
            where: { id: volUser.id },
            data: { areaCode: volUser.areaCode, district: volUser.district },
          })
          .catch(() => undefined);
      }
      if (createdNoNidChildId) {
        await prisma.beneficiary
          .delete({ where: { id: createdNoNidChildId } })
          .catch(() => undefined);
        await prisma.notification
          .deleteMany({ where: { message: { contains: 'น้องไร้บัตร' } } })
          .catch(() => undefined);
      }
      if (createdConstraintId) {
        await prisma.policyConstraint
          .delete({ where: { id: createdConstraintId } })
          .catch(() => undefined);
        await prisma.notification
          .deleteMany({
            where: { message: { contains: 'ทดสอบส่งต่อข้อจำกัด BA-006' } },
          })
          .catch(() => undefined);
      }
    }
  });

  it('BA Strategic Audit (BA-W1 to BA-W13): closed-case lock, role-aware links & district budgets, JOS feedback & escort-blocked alerts, staff optional NID, case governance, team assignments, SQL inbox, multi-province & password management', async () => {
    const [adminRes, districtRes, provRes, guardianRes] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'admin@termtem.local', password: 'TermTem@2026' })
        .expect(201),
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'district@termtem.local', password: 'TermTem@2026' })
        .expect(201),
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'province@termtem.local', password: 'TermTem@2026' })
        .expect(201),
      request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: 'guardian@termtem.local', password: 'TermTem@2026' })
        .expect(201),
    ]);

    const adminToken = adminRes.body.accessToken as string;
    sharedAdminToken = adminToken;
    const districtToken = districtRes.body.accessToken as string;
    const provToken = provRes.body.accessToken as string;
    const guardianToken = guardianRes.body.accessToken as string;

    let createdStaffChildId: string | null = null;
    let createdPendingUserId: string | null = null;
    let createdNewsId: string | null = null;
    let createdPolicyId: string | null = null;
    let createdOtherProvPolicyId: string | null = null;
    let createdConstraintId: string | null = null;

    const critCase = await prisma.beneficiary.findFirst({
      where: { caseCode: 'TT-2569-0001' },
      include: { carePlans: { include: { items: true } } },
    });
    const volUser = await prisma.user.findUnique({
      where: { email: 'volunteer@termtem.local' },
      select: { id: true },
    });

    try {
      // BA-W4: Staff creates case WITHOUT nationalId -> 201 + 'ไม่ระบุ', rejects fake areaCode (400), rejects duplicate (409)
      const staffChildName = `เด็กไร้สัญชาติ BA-W4 ${Date.now()}`;
      const staffChildRes = await request(app.getHttpServer())
        .post('/api/v1/beneficiaries')
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          fullName: staffChildName,
          birthDate: '2018-07-10',
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          province: 'อุบลราชธานี',
          guardianName: 'นางสายใจ ทดสอบ',
          guardianPhone: '081-999-0000',
        })
        .expect(201);
      createdStaffChildId = staffChildRes.body.id as string;
      expect(staffChildRes.body.nationalIdMask).toBe('ไม่ระบุ');

      await request(app.getHttpServer())
        .post('/api/v1/beneficiaries')
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          fullName: staffChildName,
          birthDate: '2018-07-10',
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          province: 'อุบลราชธานี',
          guardianName: 'นางสายใจ ทดสอบ',
          guardianPhone: '081-999-0000',
        })
        .expect(409);

      await request(app.getHttpServer())
        .post('/api/v1/beneficiaries')
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          fullName: `เด็กพื้นที่ปลอม ${Date.now()}`,
          birthDate: '2018-07-10',
          areaCode: 'NO-SUCH-AREA',
          district: 'เมืองอุบลราชธานี',
          province: 'อุบลราชธานี',
          guardianName: 'นางสายใจ ทดสอบ',
          guardianPhone: '081-999-0000',
        })
        .expect(400);

      // BA-W6: Reject manual riskLevel override (400), reject CLOSED without closeReason (400), reject CLOSED with open JOS items without forceClose (400)
      if (critCase) {
        await request(app.getHttpServer())
          .patch(`/api/v1/beneficiaries/${critCase.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ riskLevel: 'LOW' })
          .expect(400);

        await request(app.getHttpServer())
          .patch(`/api/v1/beneficiaries/${critCase.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'CLOSED' })
          .expect(400);

        await request(app.getHttpServer())
          .patch(`/api/v1/beneficiaries/${critCase.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            status: 'CLOSED',
            closeReason: 'ทดสอบปิดโดยไม่ forceClose ขณะมีงานค้าง',
          })
          .expect(400);

        const closedRes = await request(app.getHttpServer())
          .patch(`/api/v1/beneficiaries/${critCase.id}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            status: 'CLOSED',
            closeReason: 'พ้นภาวะวิกฤตและพัฒนาการดีขึ้นตามเกณฑ์',
            forceClose: true,
          })
          .expect(200);
        expect(closedRes.body.closeReason).toBe(
          'พ้นภาวะวิกฤตและพัฒนาการดีขึ้นตามเกณฑ์',
        );
        expect(closedRes.body.closedAt).toBeTruthy();

        // BA-W1: Reject guardian self-check & volunteer coordination on CLOSED case (400)
        await request(app.getHttpServer())
          .post(`/api/v1/family/cases/${critCase.id}/self-check`)
          .set('Authorization', `Bearer ${guardianToken}`)
          .send({ concernNote: 'ทดสอบส่งข้อความในเคสที่ปิดแล้ว' })
          .expect(400);

        await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${critCase.id}/coordinations`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ channel: 'PHONE', note: 'ทดสอบประสานงานเคสที่ปิดแล้ว' })
          .expect(400);

        // Restore immediately
        await prisma.beneficiary.update({
          where: { id: critCase.id },
          data: { status: critCase.status, closeReason: null, closedAt: null },
        });

        // BA-W1: Reject creating escort on DONE carePlanItem (400)
        const doneItem = critCase.carePlans
          .flatMap((p) => p.items)
          .find((i) => i.status === 'DONE');
        if (doneItem) {
          await request(app.getHttpServer())
            .post(`/api/v1/care-plan-items/${doneItem.id}/escorts`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({
              servicePlace: 'รพ.สต. ในเมือง',
              scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
            })
            .expect(400);
        }

        // BA-W3: Guardian JOS feedback triggers notification to care plan owners / case workers
        const firstPlan = critCase.carePlans[0];
        if (firstPlan) {
          const fbNote = `ยืนยันแผนทดสอบ BA-W3 ${Date.now()}`;
          await request(app.getHttpServer())
            .post(`/api/v1/family/care-plans/${firstPlan.id}/feedback`)
            .set('Authorization', `Bearer ${guardianToken}`)
            .send({ acknowledged: true, suggestion: fbNote })
            .expect(201);
          const fbNotif = await prisma.notification.findFirst({
            where: { message: { contains: fbNote } },
          });
          expect(fbNotif).toBeTruthy();
          await prisma.carePlanFeedback.deleteMany({
            where: { suggestion: fbNote },
          });
          await prisma.notification.deleteMany({
            where: { message: { contains: fbNote } },
          });
        }
      }

      // BA-W11: Multidisciplinary CaseAssignment add & remove
      if (createdStaffChildId && volUser) {
        const assignRes = await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${createdStaffChildId}/assignments`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ userId: volUser.id, roleInCase: 'SUPPORT' })
          .expect(201);
        expect(assignRes.body.user.id).toBe(volUser.id);

        await request(app.getHttpServer())
          .delete(
            `/api/v1/beneficiaries/${createdStaffChildId}/assignments/${volUser.id}`,
          )
          .set('Authorization', `Bearer ${workerToken}`)
          .expect(200);

        // Sprint 3: Cross-area Case Transfer + Lifecycle Timeline verification
        const transferRes = await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${createdStaffChildId}/transfer`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({
            targetAreaCode: 'UBN-02',
            transferNote: 'ทดสอบโอนย้ายข้ามอำเภอ Sprint 3',
          })
          .expect(201);
        expect(transferRes.body.areaCode).toBe('UBN-02');
        expect(transferRes.body.district).toBe('วารินชำราบ');

        const detailWithTimeline = await request(app.getHttpServer())
          .get(`/api/v1/beneficiaries/${createdStaffChildId}`)
          .set('Authorization', `Bearer ${workerToken}`)
          .expect(200);
        expect(Array.isArray(detailWithTimeline.body.auditTimeline)).toBe(true);
        expect(
          (detailWithTimeline.body.auditTimeline as Array<{ action: string }>).some(
            (ev) => ev.action === 'TRANSFER_CASE',
          ),
        ).toBe(true);
      }

      // Sprint 2: Guardian self-service contact update + Care Team visibility on /family/my-cases
      if (critCase) {
        const portalWithTeam = await request(app.getHttpServer())
          .get('/api/v1/family/my-cases')
          .set('Authorization', `Bearer ${guardianToken}`)
          .expect(200);
        const myChild = (
          portalWithTeam.body.cases as Array<{
            id: string;
            assignments?: unknown[];
          }>
        ).find((c) => c.id === critCase.id);
        expect(Array.isArray(myChild?.assignments)).toBe(true);

        const origPhone = critCase.guardianPhone;
        await request(app.getHttpServer())
          .patch(`/api/v1/family/cases/${critCase.id}/contact`)
          .set('Authorization', `Bearer ${guardianToken}`)
          .send({ guardianPhone: '089-111-2222' })
          .expect(200);
        await prisma.beneficiary.update({
          where: { id: critCase.id },
          data: { guardianPhone: origPhone },
        });
      }

      // Sprint 2: Escort 2-way escalate -> PolicyConstraint linkage
      const existingEscort = await prisma.serviceEscort.findFirst({
        where: { linkedConstraintId: null },
        select: { id: true, status: true },
      });
      if (existingEscort) {
        const escConstraintRes = await request(app.getHttpServer())
          .post(`/api/v1/escorts/${existingEscort.id}/escalate`)
          .set('Authorization', `Bearer ${workerToken}`)
          .expect(201);
        expect(escConstraintRes.body.id).toBeTruthy();

        const escAfter = await prisma.serviceEscort.findUnique({
          where: { id: existingEscort.id },
          select: { linkedConstraintId: true },
        });
        expect(escAfter?.linkedConstraintId).toBe(escConstraintRes.body.id);

        // Restore escort & remove test constraint
        await prisma.serviceEscort.update({
          where: { id: existingEscort.id },
          data: { status: existingEscort.status, linkedConstraintId: null },
        });
        await prisma.policyConstraint
          .delete({ where: { id: escConstraintRes.body.id } })
          .catch(() => undefined);
      }

      // BA-W2 & Sprint 3: District overview returns allocated budgets & Pre-Post outcomeComparison
      const distOverview = await request(app.getHttpServer())
        .get('/api/v1/district/overview')
        .set('Authorization', `Bearer ${districtToken}`)
        .expect(200);
      expect(Array.isArray(distOverview.body.budgets)).toBe(true);
      expect(typeof distOverview.body.totals.allocatedBudget).toBe('number');
      expect(distOverview.body.outcomeComparison).toEqual(
        expect.objectContaining({
          evaluatedCasesCount: expect.any(Number),
          baselineAverages: expect.any(Object),
          currentAverages: expect.any(Object),
        }),
      );

      // BA-W8: Resolving constraint notifies reporter
      const cRes = await request(app.getHttpServer())
        .post('/api/v1/constraints')
        .set('Authorization', `Bearer ${workerToken}`)
        .send({
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          dimension: 'HEALTH',
          severity: 'MEDIUM',
          title: 'ทดสอบปลดล็อกข้อจำกัด BA-W8',
          description: 'ตรวจสอบการแจ้งกลับผู้รายงานเมื่อแก้ไขแล้ว',
        })
        .expect(201);
      createdConstraintId = cRes.body.id as string;

      await request(app.getHttpServer())
        .patch(`/api/v1/constraints/${createdConstraintId}`)
        .set('Authorization', `Bearer ${districtToken}`)
        .send({ status: 'RESOLVED', resolutionNote: 'อนุมัติงบเดินทางแล้ว' })
        .expect(200);

      const resolvedNotif = await prisma.notification.findFirst({
        where: { message: { contains: 'ทดสอบปลดล็อกข้อจำกัด BA-W8' } },
      });
      expect(resolvedNotif).toBeTruthy();

      // BA-W10: News edit/unpublish + StrategicPolicy status update
      const newsRes = await request(app.getHttpServer())
        .post('/api/v1/news')
        .set('Authorization', `Bearer ${districtToken}`)
        .send({
          district: 'เมืองอุบลราชธานี',
          category: 'ALERT',
          title: 'ทดสอบแก้ไขข่าว BA-W10',
          content: 'รายละเอียดประกาศเฝ้าระวังทดสอบการซ่อนประกาศ',
        })
        .expect(201);
      createdNewsId = newsRes.body.id as string;

      const hiddenNews = await request(app.getHttpServer())
        .patch(`/api/v1/news/${createdNewsId}`)
        .set('Authorization', `Bearer ${districtToken}`)
        .send({ published: false })
        .expect(200);
      expect(hiddenNews.body.published).toBe(false);

      const polRes = await request(app.getHttpServer())
        .post('/api/v1/province/policies')
        .set('Authorization', `Bearer ${provToken}`)
        .send({
          fiscalYear: 2570,
          title: 'นโยบายทดสอบ BA-W10',
          objective: 'ทดสอบการเปลี่ยนสถานะนโยบายเป็นสิ้นสุดแผน',
        })
        .expect(201);
      createdPolicyId = polRes.body.id as string;

      const updatedPol = await request(app.getHttpServer())
        .patch(`/api/v1/province/policies/${createdPolicyId}`)
        .set('Authorization', `Bearer ${provToken}`)
        .send({ status: 'COMPLETED' })
        .expect(200);
      expect(updatedPol.body.status).toBe('COMPLETED');

      // BA-W13: Multi-province isolation on Province Overview
      const otherProvPolicy = await prisma.strategicPolicy.create({
        data: {
          fiscalYear: 2570,
          province: 'เชียงใหม่',
          title: 'นโยบายต่างจังหวัด BA-W13',
          objective: 'ต้องไม่โผล่ในจังหวัดอุบลราชธานี',
          status: 'ACTIVE',
        },
      });
      createdOtherProvPolicyId = otherProvPolicy.id;

      const provOverview = await request(app.getHttpServer())
        .get('/api/v1/province/overview')
        .set('Authorization', `Bearer ${provToken}`)
        .expect(200);
      expect(
        (provOverview.body.policies as Array<{ id: string }>).some(
          (p) => p.id === createdOtherProvPolicyId,
        ),
      ).toBe(false);
      expect(provOverview.body.outcomeComparison).toEqual(
        expect.objectContaining({
          evaluatedCasesCount: expect.any(Number),
          baselineAverages: expect.any(Object),
          currentAverages: expect.any(Object),
        }),
      );

      // Sprint 3: Budget <-> PolicyConstraint Impact Linkage
      if (createdPolicyId && createdConstraintId) {
        const linkedBudgetRes = await request(app.getHttpServer())
          .post('/api/v1/province/budgets')
          .set('Authorization', `Bearer ${provToken}`)
          .send({
            policyId: createdPolicyId,
            constraintId: createdConstraintId,
            district: 'เมืองอุบลราชธานี',
            title: 'งบปลดล็อกข้อจำกัดทดสอบ Sprint 3',
            allocatedAmount: 50000,
            targetBeneficiaries: 25,
          })
          .expect(201);
        expect(linkedBudgetRes.body.constraintId).toBe(createdConstraintId);
        expect(linkedBudgetRes.body.targetBeneficiaries).toBe(25);
        await prisma.emergencyBudget
          .delete({ where: { id: linkedBudgetRes.body.id } })
          .catch(() => undefined);
      }

      // BA-W5 & BA-W13: Pending staff registration notifies ADMIN, records PDPA consent, and Admin reset-password works
      const pendingEmail = `pending.baw5.${Date.now()}@termtem.local`;
      const pendingReg = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: pendingEmail,
          password: 'InitPassword@123',
          fullName: 'อสม. รออนุมัติ BA-W5',
          role: 'VOLUNTEER',
          areaCode: 'UBN-01',
          pdpaAccepted: true,
        })
        .expect(201);
      createdPendingUserId = pendingReg.body.user.id as string;
      expect(pendingReg.body.user.pdpaConsentedAt).toBeTruthy();
      expect(pendingReg.body.user.pdpaConsentVersion).toBe('1.0');

      const adminPendingNotif = await prisma.notification.findFirst({
        where: { message: { contains: pendingEmail } },
      });
      expect(adminPendingNotif).toBeTruthy();

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${createdPendingUserId}/reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newPassword: 'ResetPassword@2026' })
        .expect(200);
    } finally {
      if (critCase) {
        await prisma.beneficiary
          .update({
            where: { id: critCase.id },
            data: { status: critCase.status, closeReason: null, closedAt: null },
          })
          .catch(() => undefined);
      }
      if (createdStaffChildId) {
        await prisma.beneficiary
          .delete({ where: { id: createdStaffChildId } })
          .catch(() => undefined);
      }
      if (createdNewsId) {
        await prisma.protectionNews
          .delete({ where: { id: createdNewsId } })
          .catch(() => undefined);
      }
      if (createdPolicyId) {
        await prisma.strategicPolicy
          .delete({ where: { id: createdPolicyId } })
          .catch(() => undefined);
      }
      if (createdOtherProvPolicyId) {
        await prisma.strategicPolicy
          .delete({ where: { id: createdOtherProvPolicyId } })
          .catch(() => undefined);
      }
      if (createdConstraintId) {
        await prisma.policyConstraint
          .delete({ where: { id: createdConstraintId } })
          .catch(() => undefined);
        await prisma.notification
          .deleteMany({
            where: { message: { contains: 'ทดสอบปลดล็อกข้อจำกัด BA-W8' } },
          })
          .catch(() => undefined);
      }
      if (createdPendingUserId) {
        await prisma.notification
          .deleteMany({ where: { message: { contains: 'pending.baw5.' } } })
          .catch(() => undefined);
        await prisma.auditLog
          .deleteMany({ where: { actorId: createdPendingUserId } })
          .catch(() => undefined);
        await prisma.user
          .delete({ where: { id: createdPendingUserId } })
          .catch(() => undefined);
      }
    }
  });

  it('Direction 2 & V1.1 E2E: PDPA-safe Case Attachments (magic-byte check, RBAC/PDPA isolation, download & delete) + pure Pre-Post cohort analytics', async () => {
    const guardianToken = sharedGuardianToken;
    const execToken = sharedDistrictToken;
    const volToken = sharedVolunteerToken;

    const case1 = await prisma.beneficiary.findFirstOrThrow({
      where: { caseCode: 'TT-2569-0001' },
    });
    const case2 = await prisma.beneficiary.findFirstOrThrow({
      where: { caseCode: 'TT-2569-0002' },
    });

    let uploadedId: string | null = null;
    try {
      // 1. Reject spoofed HTML disguised as .pdf (magic-byte validation)
      await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${case1.id}/attachments`)
        .set('Authorization', `Bearer ${workerToken}`)
        .field('category', 'CONSENT_FORM')
        .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
          filename: 'fake.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);

      // 2. Upload valid PDF attachment as CASE_WORKER
      const pdfBytes = Buffer.from(
        '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n',
        'ascii',
      );
      const uploadRes = await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${case1.id}/attachments`)
        .set('Authorization', `Bearer ${workerToken}`)
        .field('category', 'CONSENT_FORM')
        .field('note', 'ใบยินยอมผู้ปกครอง E2E')
        .attach('file', pdfBytes, {
          filename: 'consent_e2e.pdf',
          contentType: 'application/pdf',
        })
        .expect(201);

      uploadedId = uploadRes.body.id as string;
      expect(uploadRes.body.mimeType).toBe('application/pdf');
      expect(uploadRes.body.storedName).toBeUndefined();

      // 3. PDPA Enforcement: LOCAL_EXECUTIVE is blocked (403) from listing & downloading
      await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${case1.id}/attachments`)
        .set('Authorization', `Bearer ${execToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${case1.id}/attachments/${uploadedId}/download`)
        .set('Authorization', `Bearer ${execToken}`)
        .expect(403);

      // 4. Cross-area VOLUNTEER (UBN-01) is blocked (403) from UBN-02 case attachments
      await request(app.getHttpServer())
        .get(`/api/v1/beneficiaries/${case2.id}/attachments`)
        .set('Authorization', `Bearer ${volToken}`)
        .expect(403);

      // 5. Linked GUARDIAN can see & download CONSENT_FORM with nosniff header,
      //    but CANNOT list or download internal HOME_VISIT_PHOTO (P0-4)
      const pngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48,
        0x44, 0x52,
      ]);
      const internalPhotoRes = await request(app.getHttpServer())
        .post(`/api/v1/beneficiaries/${case1.id}/attachments`)
        .set('Authorization', `Bearer ${workerToken}`)
        .field('category', 'HOME_VISIT_PHOTO')
        .field('note', 'ภาพบันทึกภายในห้ามเปิดเผยต่อผู้ปกครอง')
        .attach('file', pngBytes, {
          filename: 'internal_visit.png',
          contentType: 'image/png',
        })
        .expect(201);
      const internalPhotoId = internalPhotoRes.body.id as string;

      try {
        const guardianAttList = await request(app.getHttpServer())
          .get(`/api/v1/beneficiaries/${case1.id}/attachments`)
          .set('Authorization', `Bearer ${guardianToken}`)
          .expect(200);
        expect(
          (guardianAttList.body as Array<{ id: string }>).some(
            (a) => a.id === uploadedId,
          ),
        ).toBe(true);
        expect(
          (guardianAttList.body as Array<{ id: string }>).some(
            (a) => a.id === internalPhotoId,
          ),
        ).toBe(false);

        const familyPortalRes = await request(app.getHttpServer())
          .get('/api/v1/family/my-cases')
          .set('Authorization', `Bearer ${guardianToken}`)
          .expect(200);
        const portalCase1 = (
          familyPortalRes.body.cases as Array<{
            id: string;
            attachments: Array<{ id: string }>;
          }>
        ).find((c) => c.id === case1.id);
        expect(portalCase1?.attachments.some((a) => a.id === uploadedId)).toBe(
          true,
        );
        expect(
          portalCase1?.attachments.some((a) => a.id === internalPhotoId),
        ).toBe(false);

        // Blocked from downloading internal HOME_VISIT_PHOTO
        await request(app.getHttpServer())
          .get(
            `/api/v1/beneficiaries/${case1.id}/attachments/${internalPhotoId}/download`,
          )
          .set('Authorization', `Bearer ${guardianToken}`)
          .expect(403);

        // Allowed to download CONSENT_FORM safely with nosniff header
        const dlRes = await request(app.getHttpServer())
          .get(
            `/api/v1/beneficiaries/${case1.id}/attachments/${uploadedId}/download`,
          )
          .set('Authorization', `Bearer ${guardianToken}`)
          .expect(200);
        expect(dlRes.headers['x-content-type-options']).toBe('nosniff');
        expect(dlRes.headers['content-type']).toContain('application/pdf');
      } finally {
        await request(app.getHttpServer())
          .delete(`/api/v1/beneficiaries/${case1.id}/attachments/${internalPhotoId}`)
          .set('Authorization', `Bearer ${workerToken}`)
          .catch(() => undefined);
      }

      // 6. CASE_WORKER can delete attachment cleanly
      await request(app.getHttpServer())
        .delete(`/api/v1/beneficiaries/${case1.id}/attachments/${uploadedId}`)
        .set('Authorization', `Bearer ${workerToken}`)
        .expect(200);
      uploadedId = null;

      // 7. V1.1 Pre-Post Outcome Analytics exposes graduatedClosedCount cleanly
      const distOverview = await request(app.getHttpServer())
        .get('/api/v1/district/overview')
        .set('Authorization', `Bearer ${execToken}`)
        .expect(200);
      expect(typeof distOverview.body.outcomeComparison.graduatedClosedCount).toBe(
        'number',
      );

      // 8. P0-1, P0-2, P0-3: Cross-province isolation for CASE_WORKER & PROVINCIAL_COMMITTEE
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const bcrypt = require('bcryptjs') as typeof import('bcryptjs');
      const pwHash = await bcrypt.hash('TermTem@2026', 10);
      const ts = Date.now();
      const [otherCw, otherPc] = await Promise.all([
        prisma.user.create({
          data: {
            email: `p0.cw.${ts}@termtem.local`,
            passwordHash: pwHash,
            fullName: 'เจ้าหน้าที่ข้ามจังหวัด P0',
            role: 'CASE_WORKER',
            areaCode: 'KKN-01',
            district: 'เมืองขอนแก่น',
            province: 'ขอนแก่น',
            organization: 'พมจ.ขอนแก่น',
            status: 'ACTIVE',
          },
        }),
        prisma.user.create({
          data: {
            email: `p0.pc.${ts}@termtem.local`,
            passwordHash: pwHash,
            fullName: 'กรรมการจังหวัดข้ามจังหวัด P0',
            role: 'PROVINCIAL_COMMITTEE',
            areaCode: 'KKN-PROV',
            district: 'ทุกอำเภอ',
            province: 'ขอนแก่น',
            organization: 'คณะกรรมการคุ้มครองเด็ก จ.ขอนแก่น',
            status: 'ACTIVE',
          },
        }),
      ]);

      try {
        const [otherCwLogin, otherPcLogin] = await Promise.all([
          request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: otherCw.email, password: 'TermTem@2026' })
            .expect(201),
          request(app.getHttpServer())
            .post('/api/v1/auth/login')
            .send({ email: otherPc.email, password: 'TermTem@2026' })
            .expect(201),
        ]);
        const otherCwToken = otherCwLogin.body.accessToken as string;
        const otherPcToken = otherPcLogin.body.accessToken as string;

        // P0-1: Cross-province CASE_WORKER sees 0 UBN cases on /network/tasks, /network/conversations, /users/guardians
        const [netTasks, netConvs, guardList] = await Promise.all([
          request(app.getHttpServer())
            .get('/api/v1/network/tasks')
            .set('Authorization', `Bearer ${otherCwToken}`)
            .expect(200),
          request(app.getHttpServer())
            .get('/api/v1/network/conversations')
            .set('Authorization', `Bearer ${otherCwToken}`)
            .expect(200),
          request(app.getHttpServer())
            .get('/api/v1/users/guardians')
            .set('Authorization', `Bearer ${otherCwToken}`)
            .expect(200),
        ]);
        expect(netTasks.body.cases).toHaveLength(0);
        expect(netConvs.body.items).toHaveLength(0);
        expect(guardList.body).toHaveLength(0);

        // P0-1: Cross-province CASE_WORKER blocked (403) on coordinations, assessments, care-plan create, and cross-province intake
        await request(app.getHttpServer())
          .get(`/api/v1/beneficiaries/${case1.id}/coordinations`)
          .set('Authorization', `Bearer ${otherCwToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .get(`/api/v1/beneficiaries/${case1.id}/assessments`)
          .set('Authorization', `Bearer ${otherCwToken}`)
          .expect(403);
        await request(app.getHttpServer())
          .post(`/api/v1/beneficiaries/${case1.id}/care-plans`)
          .set('Authorization', `Bearer ${otherCwToken}`)
          .send({
            fiscalYear: 2569,
            title: 'แผนข้ามจังหวัด P0',
            items: [{ dimension: 'EDUCATION', goalTitle: 'ทดสอบข้ามจังหวัด' }],
          })
          .expect(403);
        await request(app.getHttpServer())
          .post('/api/v1/beneficiaries')
          .set('Authorization', `Bearer ${otherCwToken}`)
          .send({
            fullName: 'เด็กข้ามจังหวัด ทดสอบ',
            birthDate: '2018-01-01',
            areaCode: 'UBN-01',
            district: 'เมืองอุบลราชธานี',
            province: 'อุบลราชธานี',
            guardianName: 'ผู้ปกครองทดสอบ',
            guardianPhone: '080-000-0000',
          })
          .expect(403);

        // P0-2: Cross-province PROVINCIAL_COMMITTEE sees 0 UBN areas on /district/areas & blocked from mutating UBN area
        const otherAreas = await request(app.getHttpServer())
          .get('/api/v1/district/areas')
          .set('Authorization', `Bearer ${otherPcToken}`)
          .expect(200);
        expect(otherAreas.body).toHaveLength(0);

        const ubnArea = await prisma.protectionArea.findFirstOrThrow({
          where: { areaCode: 'UBN-01' },
        });
        await request(app.getHttpServer())
          .patch(`/api/v1/district/areas/${ubnArea.id}`)
          .set('Authorization', `Bearer ${otherPcToken}`)
          .send({ volunteerCount: 999 })
          .expect(403);
      } finally {
        await prisma.refreshToken
          .deleteMany({ where: { userId: { in: [otherCw.id, otherPc.id] } } })
          .catch(() => undefined);
        await prisma.user
          .deleteMany({ where: { id: { in: [otherCw.id, otherPc.id] } } })
          .catch(() => undefined);
      }
    } finally {
      if (uploadedId) {
        await request(app.getHttpServer())
          .delete(`/api/v1/beneficiaries/${case1.id}/attachments/${uploadedId}`)
          .set('Authorization', `Bearer ${workerToken}`)
          .catch(() => undefined);
      }
      await prisma.auditLog
        .deleteMany({
          where: {
            targetId: case1.id,
            action: { in: ['UPLOAD_CASE_ATTACHMENT', 'DELETE_CASE_ATTACHMENT'] },
          },
        })
        .catch(() => undefined);
    }
  });

  it('QA v2 Regression (BUG-V2-001 to BUG-V2-008): atomic refresh, per-email rate limit, PDPA guardians, closed KPI sync, area & double-submit guards', async () => {
    // BUG-V2-001: Concurrent Promise.all refresh with same cookie must NEVER issue 2 usable refresh tokens
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'worker@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const rtCookie = (loginRes.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('termtem_refresh_token='))!
      .split(';')[0];

    const [sim1, sim2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Cookie', rtCookie),
      request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Cookie', rtCookie),
    ]);
    const simStatuses = [sim1.status, sim2.status].sort();
    expect(simStatuses).toEqual([200, 401]);

    // Winner's rotated cookie must still be valid (BUG-V2-002)
    const winnerRes = sim1.status === 200 ? sim1 : sim2;
    const winnerCookie = (winnerRes.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('termtem_refresh_token='))!
      .split(';')[0];
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', winnerCookie)
      .expect(200);

    // BUG-V2-004: VOLUNTEER (UBN-01) calling GET /users/guardians must NOT see UBN-02 guardians
    const ubn02Email = `qa.ubn02.guardian.${Date.now()}@termtem.local`;
    const ubn02Reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: ubn02Email,
        password: 'ParentPass@123',
        fullName: 'ผู้ปกครองต่างเขต ทดสอบ',
        role: 'GUARDIAN',
        areaCode: 'UBN-02',
        district: 'วารินชำราบ',
      })
      .expect(201);
    const ubn02GuardianId = ubn02Reg.body.user.id as string;
    const ubn02Token = ubn02Reg.body.accessToken as string;

    const volToken = sharedVolunteerToken;

    let doubleChildId: string | null = null;
    try {
      const guardiansRes = await request(app.getHttpServer())
        .get('/api/v1/users/guardians')
        .set('Authorization', `Bearer ${volToken}`)
        .expect(200);
      expect(
        (guardiansRes.body as Array<{ email: string }>).some(
          (g) => g.email === ubn02Email,
        ),
      ).toBe(false);

      // BUG-V2-008: ADMIN cannot call POST /family/cases (must be GUARDIAN only)
      const adminToken = sharedAdminToken;
      await request(app.getHttpServer())
        .post('/api/v1/family/cases')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          fullName: 'เด็กทดสอบแอดมิน',
          birthDate: '2018-05-01',
          nationalId: '1349900000111',
          guardianPhone: '089-000-1111',
          areaCode: 'UBN-01',
        })
        .expect(403);

      // BUG-V2-006: Invalid areaCode rejected with 400 Bad Request
      await request(app.getHttpServer())
        .post('/api/v1/family/cases')
        .set('Authorization', `Bearer ${ubn02Token}`)
        .send({
          fullName: 'เด็กทดสอบพื้นที่ปลอม',
          birthDate: '2018-05-01',
          nationalId: '1349900000222',
          guardianPhone: '089-000-2222',
          areaCode: 'FAKE-999',
        })
        .expect(400);

      // BUG-V2-007: Concurrent double-submit creates only 1 child (201 + 409)
      const childPayload = {
        fullName: 'เด็กหญิงดับเบิลคลิก ทดสอบ',
        birthDate: '2019-04-20',
        nationalId: '1349900000333',
        guardianPhone: '089-000-3333',
        areaCode: 'UBN-02',
      };
      const [c1, c2] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/family/cases')
          .set('Authorization', `Bearer ${ubn02Token}`)
          .send(childPayload),
        request(app.getHttpServer())
          .post('/api/v1/family/cases')
          .set('Authorization', `Bearer ${ubn02Token}`)
          .send(childPayload),
      ]);
      const createStatuses = [c1.status, c2.status].sort();
      expect(createStatuses).toEqual([201, 409]);
      doubleChildId = c1.status === 201 ? c1.body.id : c2.body.id;

      // BUG-V2-005: Closing a CRITICAL case keeps dashboard/summary & dashboard/urgent-cases in sync
      const critCase = await prisma.beneficiary.findFirst({
        where: { caseCode: 'TT-2569-0001' },
      });
      if (critCase && critCase.status !== 'CLOSED') {
        try {
          await request(app.getHttpServer())
            .patch(`/api/v1/beneficiaries/${critCase.id}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({
              status: 'CLOSED',
              closeReason: 'ทดสอบปิดเคส QA v2 Regression',
              forceClose: true,
            })
            .expect(200);

          const [sumAfterClose, urgAfterClose] = await Promise.all([
            request(app.getHttpServer())
              .get('/api/v1/dashboard/summary')
              .set('Authorization', `Bearer ${adminToken}`)
              .expect(200),
            request(app.getHttpServer())
              .get('/api/v1/dashboard/urgent-cases')
              .query({ riskLevel: 'CRITICAL' })
              .set('Authorization', `Bearer ${adminToken}`)
              .expect(200),
          ]);
          expect(sumAfterClose.body.riskCounts.CRITICAL).toBe(
            urgAfterClose.body.meta.total,
          );
        } finally {
          await prisma.beneficiary.update({
            where: { id: critCase.id },
            data: { status: critCase.status, closeReason: null, closedAt: null },
          });
        }
      }

      // BUG-V2-003: Spoofing X-Forwarded-For cannot bypass login rate limit for same email (run last)
      const bruteEmail = `brute.qa.${Date.now()}@termtem.local`;
      let got429 = false;
      for (let i = 0; i < 18; i += 1) {
        const r = await request(app.getHttpServer())
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', `203.0.113.${10 + i}`)
          .send({ email: bruteEmail, password: 'WrongPassword@1' });
        if (r.status === 429) {
          got429 = true;
          break;
        }
      }
      expect(got429).toBe(true);
    } finally {
      if (doubleChildId) {
        await prisma.beneficiary
          .delete({ where: { id: doubleChildId } })
          .catch(() => undefined);
      }
      await prisma.notification
        .deleteMany({ where: { message: { contains: 'ดับเบิลคลิก' } } })
        .catch(() => undefined);
      await prisma.auditLog
        .deleteMany({ where: { actorId: ubn02GuardianId } })
        .catch(() => undefined);
      await prisma.user
        .delete({ where: { id: ubn02GuardianId } })
        .catch(() => undefined);
    }
  });
});
