import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  if (process.env.SEED_ONLY_IF_EMPTY === 'true') {
    const existingUsers = await prisma.user.count();
    if (existingUsers > 0) {
      console.log(
        `Database already initialized (${existingUsers} users). Skipping auto-seed.`,
      );
      return;
    }
  }

  const defaultPasswordHash = await bcrypt.hash('TermTem@2026', 10);

  // 1. Seed 5-tier ecosystem accounts + Admin
  const admin = await prisma.user.upsert({
    where: { email: 'admin@termtem.local' },
    update: {},
    create: {
      email: 'admin@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'ดร.สุรชัย พิทักษ์เด็ก',
      role: 'ADMIN',
      areaCode: 'UBN-00',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      organization: 'ศูนย์ประสานงานเติมเต็ม จังหวัดอุบลราชธานี',
      status: 'ACTIVE',
    },
  });

  const guardian = await prisma.user.upsert({
    where: { email: 'guardian@termtem.local' },
    update: {},
    create: {
      email: 'guardian@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'นางมาลี รักเรียน (ผู้ปกครอง)',
      role: 'GUARDIAN',
      areaCode: 'UBN-01',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      organization: 'ครอบครัวในเครือข่าย ต.ในเมือง',
      status: 'ACTIVE',
    },
  });

  const volunteer = await prisma.user.upsert({
    where: { email: 'volunteer@termtem.local' },
    update: {},
    create: {
      email: 'volunteer@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'นางประนอม แสงจันทร์ (อสม.)',
      role: 'VOLUNTEER',
      areaCode: 'UBN-01',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      organization: 'เครือข่าย อสม. และผู้นำชุมชน ต.ในเมือง',
      status: 'ACTIVE',
    },
  });

  const caseWorker = await prisma.user.upsert({
    where: { email: 'worker@termtem.local' },
    update: { specialtyDimension: 'SOCIAL' },
    create: {
      email: 'worker@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'น.ส.กมลวรรณ สายธาร (ฝ่ายพัฒนาฯ)',
      role: 'CASE_WORKER',
      specialtyDimension: 'SOCIAL',
      areaCode: 'UBN-01',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      organization: 'สำนักงานพัฒนาสังคมและความมั่นคงของมนุษย์ (พมจ.)',
      status: 'ACTIVE',
    },
  });

  const districtExec = await prisma.user.upsert({
    where: { email: 'district@termtem.local' },
    update: {},
    create: {
      email: 'district@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'นายอำนาจ พัฒนาถิ่น (นายอำเภอ / ผอ.รพ.)',
      role: 'LOCAL_EXECUTIVE',
      areaCode: 'UBN-01',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      organization: 'ศูนย์อำนวยการคุ้มครองเด็กระดับอำเภอ เมืองอุบลราชธานี',
      status: 'ACTIVE',
    },
  });

  const provinceCommittee = await prisma.user.upsert({
    where: { email: 'province@termtem.local' },
    update: {},
    create: {
      email: 'province@termtem.local',
      passwordHash: defaultPasswordHash,
      fullName: 'นางรัตนาภรณ์ ยุทธศาสตร์ (คณะกรรมการคุ้มครองเด็กจังหวัด)',
      role: 'PROVINCIAL_COMMITTEE',
      areaCode: 'UBN-PROV',
      district: 'ทุกอำเภอ',
      province: 'อุบลราชธานี',
      organization: 'คณะกรรมการคุ้มครองเด็กจังหวัดอุบลราชธานี',
      status: 'ACTIVE',
    },
  });

  // 2. Link first seeded beneficiary to guardian user (idempotent)
  const existingCase1 = await prisma.beneficiary.findUnique({
    where: { caseCode: 'TT-2569-0001' },
    include: { carePlans: { include: { items: true } } },
  });

  let case1Id = existingCase1?.id;
  let firstCarePlanId = existingCase1?.carePlans[0]?.id;
  let firstCarePlanItemId = existingCase1?.carePlans[0]?.items[0]?.id;

  if (existingCase1 && !existingCase1.guardianUserId) {
    await prisma.beneficiary.update({
      where: { id: existingCase1.id },
      data: { guardianUserId: guardian.id },
    });
  }

  if (!existingCase1) {
    const case1 = await prisma.beneficiary.create({
      data: {
        caseCode: 'TT-2569-0001',
        fullName: 'เด็กชายภูมิใจ รักเรียน',
        nickname: 'น้องภูมิ',
        birthDate: new Date('2014-05-18'),
        nationalIdMask: 'X-XXXX-XXXXX-45-6',
        areaCode: 'UBN-01',
        district: 'เมืองอุบลราชธานี',
        province: 'อุบลราชธานี',
        guardianName: 'นางมาลี รักเรียน (ยาย)',
        guardianPhone: '081-234-5678',
        guardianUserId: guardian.id,
        riskLevel: 'CRITICAL',
        status: 'ACTIVE',
        summary:
          'อาศัยอยู่กับยายวัย 68 ปี รายได้ไม่แน่นอน มีภาวะขาดเรียนบ่อยและน้ำหนักต่ำกว่าเกณฑ์',
        assignments: {
          create: [
            { userId: caseWorker.id, roleInCase: 'LEAD' },
            { userId: volunteer.id, roleInCase: 'SUPPORT' },
          ],
        },
        assessments: {
          create: [
            {
              assessorId: volunteer.id,
              educationScore: 38,
              socialScore: 45,
              livelihoodScore: 24,
              healthScore: 52,
              overallRisk: 'CRITICAL',
              summaryNote:
                'เยี่ยมบ้านรอบแรก: ครอบครัวขาดรายได้หลักหลังยายเจ็บป่วย ต้องการทุนอาหารและค่าเดินทางไปโรงเรียนเร่งด่วน',
            },
          ],
        },
        carePlans: {
          create: [
            {
              fiscalYear: 2569,
              title: 'แผนพัฒนาคุณภาพชีวิตรายปี 2569 — น้องภูมิ',
              status: 'ACTIVE',
              items: {
                create: [
                  {
                    ownerId: caseWorker.id,
                    dimension: 'EDUCATION',
                    goalTitle: 'ประสานทุนเสมอภาค กสศ. และจัดหาชุดนักเรียน',
                    actionDetail: 'ยื่นเอกสารร่วมกับครูประจำชั้นโรงเรียนบ้านในเมือง',
                    status: 'IN_PROGRESS',
                    dueDate: new Date('2026-06-30'),
                    progressNote: 'ยื่นคำขอทุนแล้ว รอผลอนุมัติรอบเดือนหน้า',
                  },
                  {
                    ownerId: volunteer.id,
                    dimension: 'HEALTH',
                    goalTitle: 'ติดตามภาวะโภชนาการและรับนมเสริมรายเดือน',
                    actionDetail: 'นัดชั่งน้ำหนักและตรวจสุขภาพที่ รพ.สต. ทุก 30 วัน',
                    status: 'DONE',
                    dueDate: new Date('2026-05-30'),
                    progressNote: 'ตรวจรอบแรกแล้ว น้ำหนักเพิ่มขึ้น 0.8 กก.',
                  },
                  {
                    ownerId: caseWorker.id,
                    dimension: 'LIVELIHOOD',
                    goalTitle: 'เชื่อมโยงสิทธิเบี้ยยังชีพและกองทุนอาชีพผู้สูงอายุ',
                    actionDetail: 'ช่วยยายขึ้นทะเบียนกลุ่มจักสานชุมชน',
                    status: 'TODO',
                    dueDate: new Date('2026-08-15'),
                  },
                  {
                    ownerId: admin.id,
                    dimension: 'SOCIAL',
                    goalTitle: 'ประเมินความปลอดภัยที่อยู่อาศัยและสิทธิบัตรทอง',
                    actionDetail: 'ตรวจสอบสิทธิ์การรักษาและการซ่อมแซมหลังคาบ้าน',
                    status: 'IN_PROGRESS',
                    dueDate: new Date('2026-07-31'),
                  },
                ],
              },
            },
          ],
        },
      },
      include: { carePlans: { include: { items: true } } },
    });
    case1Id = case1.id;
    firstCarePlanId = case1.carePlans[0]?.id;
    firstCarePlanItemId = case1.carePlans[0]?.items[0]?.id;
  }

  // 3. Seed System 4: Protection Areas
  const areas = [
    {
      areaCode: 'UBN-01',
      subdistrict: 'ในเมือง',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      status: 'EXPANDED',
      targetChildren: 420,
      volunteerCount: 38,
    },
    {
      areaCode: 'UBN-02',
      subdistrict: 'วารินชำราบ',
      district: 'วารินชำราบ',
      province: 'อุบลราชธานี',
      status: 'ACTIVE',
      targetChildren: 310,
      volunteerCount: 24,
    },
    {
      areaCode: 'UBN-03',
      subdistrict: 'เมืองเดช',
      district: 'เดชอุดม',
      province: 'อุบลราชธานี',
      status: 'ACTIVE',
      targetChildren: 260,
      volunteerCount: 19,
    },
    {
      areaCode: 'UBN-04',
      subdistrict: 'ขามใหญ่',
      district: 'เมืองอุบลราชธานี',
      province: 'อุบลราชธานี',
      status: 'PLANNING',
      targetChildren: 185,
      volunteerCount: 9,
    },
  ];
  for (const area of areas) {
    await prisma.protectionArea.upsert({
      where: { areaCode: area.areaCode },
      update: {},
      create: area,
    });
  }

  // 4. Seed System 1 & 2 records (CoordinationLog, ServiceEscort, CarePlanFeedback)
  if (case1Id && (await prisma.coordinationLog.count()) === 0) {
    await prisma.coordinationLog.createMany({
      data: [
        {
          beneficiaryId: case1Id,
          volunteerId: volunteer.id,
          channel: 'HOME_VISIT',
          note: 'เข้าเยี่ยมบ้านพูดคุยสร้างความเข้าใจกับยายมาลีเรื่องสิทธิทุนการศึกษาและการตรวจสุขภาพ ยายยินยอมเข้าร่วมแผนเติมเต็ม',
          guardianConsented: true,
        },
      ],
    });
  }

  if (firstCarePlanItemId && (await prisma.serviceEscort.count()) === 0) {
    await prisma.serviceEscort.create({
      data: {
        carePlanItemId: firstCarePlanItemId,
        volunteerId: volunteer.id,
        servicePlace: 'โรงเรียนบ้านในเมือง และ รพ.สต. ในเมือง',
        scheduledAt: new Date('2026-12-20T09:00:00Z'),
        status: 'SCHEDULED',
        barrierNote: 'ครอบครัวไม่มีรถจักรยานยนต์ อสม. อาสาขับรถพาไปยื่นเอกสารและตรวจสุขภาพ',
      },
    });
  }

  if (firstCarePlanId && (await prisma.carePlanFeedback.count()) === 0) {
    await prisma.carePlanFeedback.create({
      data: {
        carePlanId: firstCarePlanId,
        guardianId: guardian.id,
        acknowledged: true,
        suggestion: 'ขอบคุณมากค่ะ อยากให้ช่วยนัดวันตรวจสุขภาพเป็นช่วงเช้าวันเสาร์เพื่อไม่ให้น้องภูมิขาดเรียน',
      },
    });
  }

  // 5. Seed System 4 & 1: Protection News & Family Literacy Hub
  if ((await prisma.protectionNews.count()) === 0) {
    await prisma.protectionNews.createMany({
      data: [
        {
          authorId: districtExec.id,
          district: 'เมืองอุบลราชธานี',
          category: 'NEWS',
          dimension: 'EDUCATION',
          title: 'เปิดรับคำขอทุนเสมอภาค กสศ. และชุดนักเรียนภาคเรียนที่ 2/2569',
          content:
            'เทศบาลนครและโรงเรียนในสังกัดอำเภอเมืองอุบลราชธานี เปิดยื่นคำขอทุนเสมอภาคสำหรับครัวเรือนเปราะบาง ผ่านทีมครูประจำชั้นและ อสม. ในพื้นที่ได้ถึงวันที่ 30 ธันวาคมนี้',
          published: true,
        },
        {
          authorId: districtExec.id,
          district: 'ทั้งจังหวัด',
          category: 'ALERT',
          dimension: 'HEALTH',
          title: 'เฝ้าระวังโรคไข้หวัดใหญ่และโภชนาการเด็กเล็กช่วงฤดูหนาว',
          content:
            'สสอ. แนะนำผู้ปกครองพาเด็กอายุต่ำกว่า 6 ปี เข้ารับการชั่งน้ำหนักและฉีดวัคซีนป้องกันไข้หวัดใหญ่ฟรีได้ที่ รพ.สต. ใกล้บ้านทุกแห่ง',
          published: true,
        },
        {
          authorId: caseWorker.id,
          district: 'ทั้งจังหวัด',
          category: 'LITERACY',
          dimension: 'SOCIAL',
          title: 'คู่มือความรอบรู้ผู้ปกครอง: 5 สัญญาณเตือนภาวะคุกคามคุณภาพชีวิตเด็ก',
          content:
            '1) ขาดเรียนเกิน 3 วันต่อเดือน 2) น้ำหนักต่ำกว่าเกณฑ์หรือซึมเศร้า 3) รายได้ครัวเรือนไม่เพียงพอค่าอาหาร 4) ขาดผู้ดูแลที่ปลอดภัย 5) เข้าไม่ถึงสิทธิหลักประกันสุขภาพ หากพบสัญญาณใดให้กดแจ้ง อสม. ผ่านระบบเติมเต็มได้ทันที',
          published: true,
        },
        {
          authorId: caseWorker.id,
          district: 'ทั้งจังหวัด',
          category: 'LITERACY',
          dimension: 'LIVELIHOOD',
          title: 'ช่องทางเข้าถึงสวัสดิการและกองทุนอาชีพชุมชนสำหรับครอบครัวเปราะบาง',
          content:
            'ผู้ปกครองสามารถตรวจสอบสิทธิ์เงินอุดหนุนเด็กแรกเกิด เบี้ยผู้สูงอายุ และกลุ่มฝึกอาชีพระยะสั้นของ อปท. โดยขอให้ อสม. เป็นผู้ช่วยพาเข้าบริการ',
          published: true,
        },
      ],
    });
  }

  // 6. Seed System 3 -> 4 -> 5: Policy Constraints (Service Bottlenecks)
  if ((await prisma.policyConstraint.count()) === 0) {
    await prisma.policyConstraint.createMany({
      data: [
        {
          reporterId: caseWorker.id,
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          dimension: 'LIVELIHOOD',
          severity: 'EMERGENCY',
          title: 'ขาดงบฉุกเฉินช่วยเหลือค่าครองชีพและซ่อมบ้านเร่งด่วนสำหรับครัวเรือนวิกฤต',
          description:
            'พบครอบครัวเปราะบาง 8 หลังคาเรือนในเขต อ.เมือง หลังคารั่วและขาดรายได้หลังภาวะน้ำท่วมขัง งบปกติของ อปท. ไม่เพียงพอ',
          level: 'PROVINCE',
          status: 'IN_REVIEW',
          resolutionNote: 'เสนอเข้าวาระคณะกรรมการคุ้มครองเด็กจังหวัดเพื่ออนุมัติกองทุนฉุกเฉิน',
        },
        {
          reporterId: caseWorker.id,
          areaCode: 'UBN-02',
          district: 'วารินชำราบ',
          dimension: 'HEALTH',
          severity: 'HIGH',
          title: 'ขาดแคลนนักจิตวิทยาเด็กและบริการกระตุ้นพัฒนาการเชิงรุกใน รพ.สต.',
          description:
            'เด็กกลุ่มเสี่ยงพัฒนาการล่าช้าใน อ.วารินชำราบ ต้องรอคิวส่งต่อโรงพยาบาลศูนย์นานกว่า 60 วัน',
          level: 'PROVINCE',
          status: 'OPEN',
        },
        {
          reporterId: volunteer.id,
          areaCode: 'UBN-01',
          district: 'เมืองอุบลราชธานี',
          dimension: 'EDUCATION',
          severity: 'MEDIUM',
          title: 'ต้องการรถรับส่งหรือค่าเดินทางสำหรับเด็กกลุ่มเสี่ยงหลุดจากระบบ',
          description:
            'เด็ก 5 รายในชุมชนรอบนอกไม่มีพาหนะเดินทางไปโรงเรียน ทำให้ขาดเรียนเฉลี่ยสัปดาห์ละ 2 วัน',
          level: 'DISTRICT',
          status: 'OPEN',
        },
      ],
    });
  }

  // 7. Seed System 5: Strategic Policies & Emergency Budgets
  if ((await prisma.strategicPolicy.count()) === 0) {
    await prisma.strategicPolicy.create({
      data: {
        fiscalYear: 2569,
        title: 'ยุทธศาสตร์คุ้มครองเด็กไร้รอยต่อ 4 มิติ จังหวัดอุบลราชธานี ปี 2569',
        dimension: 'ALL',
        objective:
          'ขยายพื้นที่คุ้มครองเด็กให้ครอบคลุม 100% ทุกตำบล และลดเคสวิกฤตลงอย่างน้อย 40% ภายในปีงบประมาณ 2569',
        status: 'ACTIVE',
        budgets: {
          create: [
            {
              district: 'เมืองอุบลราชธานี',
              title: 'กองทุนฉุกเฉินช่วยเหลือค่าอาหาร ค่าเดินทาง และซ่อมที่อยู่อาศัยกลุ่มเปราะบาง',
              allocatedAmount: 850000,
              disbursedAmount: 420000,
              isEmergency: true,
              status: 'APPROVED',
            },
            {
              district: 'วารินชำราบ',
              title: 'งบสนับสนุนทีมสหวิชาชีพเคลื่อนที่ (Mobile Health & Psychology)',
              allocatedAmount: 600000,
              disbursedAmount: 180000,
              isEmergency: true,
              status: 'APPROVED',
            },
            {
              district: 'เดชอุดม',
              title: 'งบขยายพื้นที่คุ้มครองเด็กและอบรม อสม. เครือข่ายเติมเต็ม',
              allocatedAmount: 450000,
              disbursedAmount: 450000,
              isEmergency: false,
              status: 'DISBURSED',
            },
          ],
        },
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: provinceCommittee.id,
        action: 'SEED_FIVE_SYSTEMS',
        targetType: 'STRATEGIC_POLICY',
        targetId: 'FY2569',
        detail: 'Seeded 5-tier TermTem ecosystem data',
      },
    });
  }

  console.log('5-system seed completed successfully.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
