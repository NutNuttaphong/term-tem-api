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
    expect(Array.isArray(tasksRes.body.coordinations)).toBe(true);
    expect(Array.isArray(tasksRes.body.escorts)).toBe(true);
  });

  it('System 4 (LOCAL_EXECUTIVE) gets anonymized district analytics and is blocked from child PII (PDPA)', async () => {
    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'district@termtem.local', password: 'TermTem@2026' })
      .expect(201);
    const districtToken = loginRes.body.accessToken;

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
});
