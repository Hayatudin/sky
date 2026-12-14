import { db } from '../db';
import { sql } from 'drizzle-orm';

async function getExistingTables(): Promise<Set<string>> {
  const [rows] = (await db.execute(sql`SHOW TABLES`)) as any[];
  const tables = new Set<string>();
  for (const row of rows || []) {
    const val = Object.values(row)[0];
    if (typeof val === 'string') tables.add(val.toLowerCase());
  }
  return tables;
}

async function getTableColumnMap(tableName: string): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  try {
    const [rows] = (await db.execute(sql.raw(`SHOW COLUMNS FROM \`${tableName}\``))) as any[];
    for (const row of rows || []) {
      if (row?.Field) map.set(String(row.Field).toLowerCase(), row);
    }
  } catch {
    // Table may not exist yet
  }
  return map;
}

async function getTableIndexes(tableName: string): Promise<Set<string>> {
  const set = new Set<string>();
  try {
    const [rows] = (await db.execute(sql.raw(`SHOW INDEX FROM \`${tableName}\``))) as any[];
    for (const row of rows || []) {
      if (row?.Key_name) set.add(String(row.Key_name).toLowerCase());
    }
  } catch {
    // Table may not exist yet
  }
  return set;
}

export async function ensureDatabaseSchema() {
  console.log('🔧 Starting database self-healing schema checks...');

  // Fail fast if DB is unreachable so startup doesn't pile 90 doomed queries into the pool
  try {
    await Promise.race([
      db.execute(sql`SELECT 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error('DB ping timed out after 3000ms')), 3000)),
    ]);
  } catch (pingErr: any) {
    console.warn('⚠️ Skipping self-healing checks (database unreachable at boot):', pingErr?.message || pingErr);
    return;
  }

  let existingTables = new Set<string>();
  try {
    existingTables = await getExistingTables();
  } catch (e: any) {
    console.warn('⚠️ Failed listing tables:', e?.message || e);
  }

  // 1. Create Core Better Auth Tables
  if (!existingTables.has('user')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`User\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`name\` VARCHAR(191) NOT NULL,
        \`email\` VARCHAR(191) NOT NULL,
        \`emailVerified\` TINYINT(1) NOT NULL DEFAULT 0,
        \`image\` VARCHAR(191) NULL,
        \`role\` VARCHAR(191) NOT NULL DEFAULT 'user',
        \`agency\` VARCHAR(191) NULL,
        \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky',
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`User_email_key\` (\`email\`),
        INDEX \`User_email_idx\` (\`email\`),
        INDEX \`User_role_idx\` (\`role\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'User' table.`);
  } catch (e: any) {
    console.warn('⚠️ User table check warning:', e.message || e);
  }
  }

  const userColsInitial = await getTableColumnMap('User');
  if (!userColsInitial.has('agency')) {
    try {
      await db.execute(sql`ALTER TABLE \`User\` ADD COLUMN \`agency\` VARCHAR(191) NULL`);
      console.log(`✅ Successfully added column 'agency' to User table.`);
    } catch (e: any) {
      const msg = e.message || String(e);
      if (!msg.includes('Duplicate column') && !msg.includes('already exists')) {
        console.warn(`⚠️ User column fallback update warning for 'agency':`, msg);
      }
    }
  }

  if (!existingTables.has('session')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Session\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`expiresAt\` DATETIME(3) NOT NULL,
        \`token\` VARCHAR(191) NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        \`ipAddress\` VARCHAR(191) NULL,
        \`userAgent\` TEXT NULL,
        \`userId\` VARCHAR(191) NOT NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`Session_token_key\` (\`token\`),
        INDEX \`Session_token_idx\` (\`token\`),
        INDEX \`Session_userId_idx\` (\`userId\`),
        FOREIGN KEY (\`userId\`) REFERENCES \`User\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Session' table.`);
  } catch (e: any) {
    console.warn('⚠️ Session table check warning:', e.message || e);
  }
  }

  if (!existingTables.has('account')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Account\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`accountId\` VARCHAR(191) NOT NULL,
        \`providerId\` VARCHAR(191) NOT NULL,
        \`accessToken\` TEXT NULL,
        \`refreshToken\` TEXT NULL,
        \`idToken\` TEXT NULL,
        \`accessTokenExpiresAt\` DATETIME(3) NULL,
        \`refreshTokenExpiresAt\` DATETIME(3) NULL,
        \`scope\` VARCHAR(191) NULL,
        \`password\` VARCHAR(191) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        \`userId\` VARCHAR(191) NOT NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`Account_userId_idx\` (\`userId\`),
        INDEX \`Account_providerId_accountId_idx\` (\`providerId\`, \`accountId\`),
        FOREIGN KEY (\`userId\`) REFERENCES \`User\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Account' table.`);
  } catch (e: any) {
    console.warn('⚠️ Account table check warning:', e.message || e);
  }
  }

  if (!existingTables.has('verification')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Verification\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`identifier\` VARCHAR(191) NOT NULL,
        \`value\` VARCHAR(191) NOT NULL,
        \`expiresAt\` DATETIME(3) NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        INDEX \`Verification_identifier_idx\` (\`identifier\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Verification' table.`);
  } catch (e: any) {
    console.warn('⚠️ Verification table check warning:', e.message || e);
  }
  }

  // 1b. Create Leader Table
  if (!existingTables.has('leader')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Leader\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`name\` VARCHAR(191) NOT NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`Leader_name_key\` (\`name\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Leader' table.`);
  } catch (e: any) {
    console.warn('⚠️ Leader table check warning:', e.message || e);
  }
  }

  // 2. Create Broker Table
  if (!existingTables.has('broker')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Broker\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`name\` VARCHAR(191) NOT NULL,
        \`isLocked\` TINYINT(1) NOT NULL DEFAULT 0,
        \`leaderId\` VARCHAR(191) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`Broker_name_key\` (\`name\`),
        INDEX \`Broker_leaderId_idx\` (\`leaderId\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Broker' table.`);
  } catch (e: any) {
    console.warn('⚠️ Broker table check warning:', e.message || e);
  }
  }

  // 3. Create Candidate Table
  if (!existingTables.has('candidate')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Candidate\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`shelfId\` VARCHAR(191) NULL,
        \`passportNumber\` VARCHAR(191) NOT NULL,
        \`surname\` VARCHAR(191) NOT NULL,
        \`givenNames\` VARCHAR(191) NOT NULL,
        \`dateOfBirth\` DATETIME(3) NOT NULL,
        \`gender\` VARCHAR(191) NOT NULL,
        \`nationality\` VARCHAR(191) NOT NULL,
        \`issuingCountry\` VARCHAR(191) NOT NULL,
        \`dateOfIssue\` DATETIME(3) NOT NULL,
        \`dateOfExpiry\` DATETIME(3) NOT NULL,
        \`placeOfBirth\` VARCHAR(191) NOT NULL,
        \`maritalStatus\` VARCHAR(191) NOT NULL,
        \`numberOfChildren\` INT NOT NULL DEFAULT 0,
        \`religion\` VARCHAR(191) NOT NULL,
        \`bloodType\` VARCHAR(191) NOT NULL,
        \`height\` VARCHAR(191) NULL,
        \`weight\` VARCHAR(191) NULL,
        \`phone\` VARCHAR(191) NULL,
        \`additionalPhones\` JSON NULL,
        \`email\` VARCHAR(191) NULL,
        \`address\` VARCHAR(191) NULL,
        \`city\` VARCHAR(191) NULL,
        \`state\` VARCHAR(191) NULL,
        \`country\` VARCHAR(191) NULL,
        \`idNumber\` VARCHAR(191) NULL,
        \`job\` VARCHAR(191) NULL,
        \`educationLevel\` VARCHAR(191) NULL,
        \`languages\` JSON NULL,
        \`workExperience\` JSON NULL,
        \`skills\` JSON NULL,
        \`medicalStatus\` VARCHAR(191) NOT NULL DEFAULT 'Pending',
        \`biometricStatus\` VARCHAR(191) NOT NULL DEFAULT 'Pending',
        \`medicalDate\` DATETIME(3) NULL,
        \`biometricDate\` DATETIME(3) NULL,
        \`knownConditions\` VARCHAR(191) NULL,
        \`cvDeadline\` DATETIME(3) NULL,
        \`emergencyContactName\` VARCHAR(191) NULL,
        \`emergencyContactRelation\` VARCHAR(191) NULL,
        \`emergencyContactPhone\` VARCHAR(191) NULL,
        \`emergencyContactAddress\` VARCHAR(191) NULL,
        \`passportImageUrl\` VARCHAR(191) NULL,
        \`facePhotoUrl\` VARCHAR(191) NULL,
        \`fullBodyPhotoUrl\` VARCHAR(191) NULL,
        \`cocDocumentUrl\` LONGTEXT NULL,
        \`medicalDocumentUrl\` VARCHAR(191) NULL,
        \`candidateIdImageUrl\` LONGTEXT NULL,
        \`relativeIdImageUrl\` LONGTEXT NULL,
        \`labourId\` VARCHAR(191) NULL,
        \`isRequested\` TINYINT(1) NOT NULL DEFAULT 0,
        \`visaOrContractNumber\` VARCHAR(191) NULL,
        \`isFlagged\` TINYINT(1) NOT NULL DEFAULT 0,
        \`flaggedAt\` DATETIME(3) NULL,
        \`Youtube_URL\` VARCHAR(191) NULL,
        \`quickVideoUrl\` LONGTEXT NULL,
        \`registeredAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`status\` VARCHAR(191) NOT NULL DEFAULT 'pending',
        \`visaSelected\` TINYINT(1) NOT NULL DEFAULT 0,
        \`visaDate\` DATETIME(3) NULL,
        \`salary\` VARCHAR(191) NULL DEFAULT '1000SR',
        \`agency\` VARCHAR(191) NULL DEFAULT 'Sky',
        \`flightStatus\` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
        \`brokerPhone\` VARCHAR(191) NULL,
        \`brokerId\` VARCHAR(191) NULL,
        \`registeredById\` VARCHAR(191) NULL,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`Candidate_passportNumber_key\` (\`passportNumber\`),
        INDEX \`Candidate_passportNumber_idx\` (\`passportNumber\`),
        INDEX \`Candidate_nationality_idx\` (\`nationality\`),
        FOREIGN KEY (\`brokerId\`) REFERENCES \`Broker\`(\`id\`) ON DELETE SET NULL ON UPDATE CASCADE,
        FOREIGN KEY (\`registeredById\`) REFERENCES \`User\`(\`id\`) ON DELETE SET NULL ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Candidate' table.`);
  } catch (e: any) {
    console.warn('⚠️ Candidate table check warning:', e.message || e);
  }
  }

  // 4. Create QuickRegistration Table
  if (!existingTables.has('quickregistration')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`QuickRegistration\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`passportNumber\` VARCHAR(191) NOT NULL,
        \`passportType\` VARCHAR(191) NOT NULL DEFAULT 'original',
        \`surname\` VARCHAR(191) NOT NULL,
        \`givenNames\` VARCHAR(191) NOT NULL,
        \`dateOfBirth\` VARCHAR(191) NULL,
        \`gender\` VARCHAR(191) NULL,
        \`nationality\` VARCHAR(191) NULL,
        \`dateOfExpiry\` VARCHAR(191) NULL,
        \`issuingCountry\` VARCHAR(191) NULL,
        \`placeOfBirth\` VARCHAR(191) NULL,
        \`educationLevel\` VARCHAR(191) NULL,
        \`jobExperience\` LONGTEXT NULL,
        \`maritalStatus\` VARCHAR(191) NULL,
        \`numberOfChildren\` INT NOT NULL DEFAULT 0,
        \`passportImageUrl\` LONGTEXT NULL,
        \`religion\` VARCHAR(191) NULL,
        \`phone\` VARCHAR(191) NULL,
        \`relativePhones\` JSON NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`verificationStatus\` VARCHAR(191) NOT NULL DEFAULT 'pending',
        \`musanedCvUrl\` LONGTEXT NULL,
        \`verificationNotes\` VARCHAR(191) NULL,
        \`verifiedAt\` DATETIME(3) NULL,
        \`promotedAt\` DATETIME(3) NULL,
        \`promotedCandidateId\` VARCHAR(191) NULL,
        \`cocDocumentUrl\` LONGTEXT NULL,
        \`labourId\` VARCHAR(191) NULL,
        \`candidateIdImageUrl\` LONGTEXT NULL,
        \`relativeIdImageUrl\` LONGTEXT NULL,
        \`agency\` VARCHAR(191) NULL DEFAULT 'Sky',
        \`videoUrl\` VARCHAR(500) NULL,
        \`brokerId\` VARCHAR(191) NULL,
        PRIMARY KEY (\`id\`),
        INDEX \`QuickRegistration_createdAt_idx\` (\`createdAt\`),
        INDEX \`QuickRegistration_brokerId_idx\` (\`brokerId\`),
        FOREIGN KEY (\`brokerId\`) REFERENCES \`Broker\`(\`id\`) ON DELETE SET NULL ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'QuickRegistration' table.`);
  } catch (e: any) {
    console.warn('⚠️ QuickRegistration table check warning:', e.message || e);
  }
  }

  // 5. Create GeneratedCV Table
  if (!existingTables.has('generatedcv')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`GeneratedCV\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`candidateId\` VARCHAR(191) NOT NULL,
        \`templateId\` VARCHAR(191) NOT NULL,
        \`facePhotoUrl\` TEXT NULL,
        \`fullBodyPhotoUrl\` TEXT NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        INDEX \`GeneratedCV_templateId_idx\` (\`templateId\`),
        INDEX \`GeneratedCV_candidateId_idx\` (\`candidateId\`),
        FOREIGN KEY (\`candidateId\`) REFERENCES \`Candidate\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'GeneratedCV' table.`);
  } catch (e: any) {
    console.warn('⚠️ GeneratedCV table check warning:', e.message || e);
  }
  }

  // 6. Create Notification Table
  if (!existingTables.has('notification')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Notification\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`title\` VARCHAR(191) NOT NULL,
        \`message\` VARCHAR(191) NOT NULL,
        \`isRead\` TINYINT(1) NOT NULL DEFAULT 0,
        \`candidateId\` VARCHAR(191) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        INDEX \`Notification_createdAt_idx\` (\`createdAt\`),
        INDEX \`Notification_isRead_idx\` (\`isRead\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Notification' table.`);
  } catch (e: any) {
    console.warn('⚠️ Notification table check warning:', e.message || e);
  }
  }

  // 7. Create/Heal PreRegisteredVideo Table
  if (!existingTables.has('preregisteredvideo')) {
  try {
    let hasPassportNumber = false;
    let hasFacePhoto = false;
    let hasFullBodyPhoto = false;
    let hasFullName = false;

    try {
      const [columns] = await db.execute(sql`SHOW COLUMNS FROM \`PreRegisteredVideo\``) as any[];
      hasPassportNumber = columns.some((c: any) => c.Field === 'passportNumber');
      hasFacePhoto = columns.some((c: any) => c.Field === 'facePhotoUrl');
      hasFullBodyPhoto = columns.some((c: any) => c.Field === 'fullBodyPhotoUrl');
      hasFullName = columns.some((c: any) => c.Field === 'fullName');
    } catch (_) {
      // Table doesn't exist yet, we will create it below
    }

    if (hasFullName) {
      try {
        await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` DROP INDEX \`PreRegisteredVideo_fullName_key\``);
      } catch (_) {}
      try {
        await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` CHANGE COLUMN \`fullName\` \`passportNumber\` VARCHAR(191) NOT NULL`);
        await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` ADD UNIQUE KEY \`PreRegisteredVideo_passportNumber_key\` (\`passportNumber\`)`);
        console.log(`✅ Successfully updated PreRegisteredVideo table: renamed 'fullName' to 'passportNumber' and made it unique.`);
        hasPassportNumber = true;
      } catch (e: any) {
        console.warn('⚠️ PreRegisteredVideo migration warning:', e.message || e);
      }
    } else if (!hasPassportNumber) {
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS \`PreRegisteredVideo\` (
          \`id\` VARCHAR(191) NOT NULL,
          \`passportNumber\` VARCHAR(191) NOT NULL,
          \`videoUrl\` TEXT NOT NULL,
          \`facePhotoUrl\` TEXT NULL,
          \`fullBodyPhotoUrl\` TEXT NULL,
          \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`PreRegisteredVideo_passportNumber_key\` (\`passportNumber\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
      `);
      console.log(`✅ Verified/Created 'PreRegisteredVideo' table.`);
      hasPassportNumber = true;
      hasFacePhoto = true;
      hasFullBodyPhoto = true;
    }

    // Incremental column checks for facePhotoUrl and fullBodyPhotoUrl
    if (hasPassportNumber) {
      if (!hasFacePhoto) {
        try {
          await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` ADD COLUMN \`facePhotoUrl\` TEXT NULL`);
          console.log(`✅ Successfully added column 'facePhotoUrl' to PreRegisteredVideo table.`);
        } catch (_) {}
      }
      if (!hasFullBodyPhoto) {
        try {
          await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` ADD COLUMN \`fullBodyPhotoUrl\` TEXT NULL`);
          console.log(`✅ Successfully added column 'fullBodyPhotoUrl' to PreRegisteredVideo table.`);
        } catch (_) {}
      }
    }
  } catch (e: any) {
    console.warn('⚠️ PreRegisteredVideo table self-healing warning:', e.message || e);
  }
  } else {
    const preRegCols = await getTableColumnMap('PreRegisteredVideo');
    if (!preRegCols.has('facephotourl')) {
      try {
        await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` ADD COLUMN \`facePhotoUrl\` TEXT NULL`);
      } catch (_) {}
    }
    if (!preRegCols.has('fullbodyphotourl')) {
      try {
        await db.execute(sql`ALTER TABLE \`PreRegisteredVideo\` ADD COLUMN \`fullBodyPhotoUrl\` TEXT NULL`);
      } catch (_) {}
    }
  }

  // 8. Create Invoice Table
  if (!existingTables.has('invoice')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`Invoice\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`candidateId\` VARCHAR(191) NOT NULL,
        \`lmisQrCodeUrl\` TEXT NOT NULL,
        \`insuranceUrl\` TEXT NOT NULL,
        \`ticketUrl\` TEXT NOT NULL,
        \`price\` VARCHAR(191) NOT NULL,
        \`isDelivered\` TINYINT(1) NOT NULL DEFAULT 0,
        \`isDownloaded\` TINYINT(1) NOT NULL DEFAULT 0,
        \`deployedDate\` DATETIME(3) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`),
        INDEX \`Invoice_candidateId_idx\` (\`candidateId\`),
        FOREIGN KEY (\`candidateId\` ) REFERENCES \`Candidate\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'Invoice' table.`);

    // Incremental check: alter Invoice table to add isDownloaded column if missing
    try {
      await db.execute(sql`ALTER TABLE \`Invoice\` ADD COLUMN \`isDownloaded\` TINYINT(1) NOT NULL DEFAULT 0`);
      console.log(`✅ Successfully added column 'isDownloaded' to Invoice table.`);
    } catch (e: any) {
      const msg = e.message || String(e);
      if (!msg.includes('Duplicate column') && !msg.includes('already exists')) {
        console.warn(`⚠️ Invoice column fallback update warning for 'isDownloaded':`, msg);
      }
    }
  } catch (e: any) {
    console.warn('⚠️ Invoice table check warning:', e.message || e);
  }
  } else {
    const invoiceCols = await getTableColumnMap('Invoice');
    if (!invoiceCols.has('isdownloaded')) {
      try {
        await db.execute(sql`ALTER TABLE \`Invoice\` ADD COLUMN \`isDownloaded\` TINYINT(1) NOT NULL DEFAULT 0`);
        console.log(`✅ Successfully added column 'isDownloaded' to Invoice table.`);
      } catch (_) {}
    }
  }

  // 9. Create TemplatePrice Table
  if (!existingTables.has('templateprice')) {
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS \`TemplatePrice\` (
        \`templateId\` VARCHAR(191) NOT NULL,
        \`price\` VARCHAR(191) NOT NULL,
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`templateId\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    `);
    console.log(`✅ Verified/Created 'TemplatePrice' table.`);
  } catch (e: any) {
    console.warn('⚠️ TemplatePrice table check warning:', e.message || e);
  }
  }

  // 9b. Create Passport Table (Auto-migrated if older schema detected)
  try {
    const passportCols = existingTables.has('passport') ? await getTableColumnMap('Passport') : new Map<string, any>();
    if (!existingTables.has('passport') || !passportCols.has('shelfno')) {
      if (existingTables.has('passport')) {
        console.log('🔄 Old Passport table detected. Recreating to match new schema...');
        await db.execute(sql`DROP TABLE IF EXISTS \`Passport\``);
      }

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS \`Passport\` (
          \`id\` VARCHAR(191) NOT NULL,
          \`shelfNo\` VARCHAR(191) NOT NULL,
          \`fullName\` VARCHAR(191) NOT NULL,
          \`passportNumber\` VARCHAR(191) NOT NULL,
          \`passportImageUrl\` LONGTEXT NULL,
          \`status\` VARCHAR(191) NOT NULL DEFAULT 'Available',
          \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          PRIMARY KEY (\`id\`),
          UNIQUE KEY \`Passport_passportNumber_key\` (\`passportNumber\`),
          INDEX \`Passport_passportNumber_idx\` (\`passportNumber\`),
          INDEX \`Passport_status_idx\` (\`status\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
      `);
      console.log(`✅ Verified/Created 'Passport' table.`);
    }
  } catch (e: any) {
    console.warn('⚠️ Passport table check warning:', e.message || e);
  }

  // Check columns once per table to avoid firing 60+ blind ALTER TABLE metadata locks on every restart
  const candidateColsMap = await getTableColumnMap('Candidate');
  if (candidateColsMap.has('sponsor name')) {
    try {
      await db.execute(sql`ALTER TABLE \`Candidate\` CHANGE COLUMN \`sponsor name\` \`sponsorName\` VARCHAR(191) NULL`);
    } catch (_) {}
  } else if (candidateColsMap.has('sponsor_name')) {
    try {
      await db.execute(sql`ALTER TABLE \`Candidate\` CHANGE COLUMN \`sponsor_name\` \`sponsorName\` VARCHAR(191) NULL`);
    } catch (_) {}
  }

  const candidateColumns = [
    { name: 'registeredById', type: 'VARCHAR(191) NULL' },
    { name: 'visaDate', type: 'DATETIME(3) NULL' },
    { name: 'salary', type: "VARCHAR(191) NULL DEFAULT '1000SR'" },
    { name: 'quickVideoUrl', type: 'LONGTEXT NULL' },
    { name: 'cocDocumentUrl', type: 'LONGTEXT NULL' },
    { name: 'labourId', type: 'VARCHAR(191) NULL' },
    { name: 'candidateIdImageUrl', type: 'LONGTEXT NULL' },
    { name: 'relativeIdImageUrl', type: 'LONGTEXT NULL' },
    { name: 'deployedDate', type: 'DATETIME(3) NULL' },
    { name: 'isLocked', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'cvDownloaded', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'allowVideo', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'embassyIssue', type: "VARCHAR(191) NOT NULL DEFAULT 'No'" },
    { name: 'cocStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'No'" },
    { name: 'tasheerStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'No'" },
    { name: 'wakalaStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'Unpaid'" },
    { name: 'qrCodeStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'No'" },
    { name: 'selectedType', type: "VARCHAR(191) NOT NULL DEFAULT 'Private'" },
    { name: 'travelDate', type: 'DATETIME(3) NULL' },
    { name: 'agencyStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'Under Process'" },
    { name: 'agencySelected', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'price', type: 'VARCHAR(191) NULL' },
    { name: 'flightStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'PENDING'" },
    { name: 'lmisStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'Pending'" },
    { name: 'embassyStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'ready to embassy'" },
    { name: 'sponsorName', type: 'VARCHAR(191) NULL' },
    { name: 'isFlagged', type: 'TINYINT(1) NOT NULL DEFAULT 0' },
    { name: 'flaggedAt', type: 'DATETIME(3) NULL' },
    { name: 'brokerPhone', type: 'VARCHAR(191) NULL' }
  ];

  for (const col of candidateColumns) {
    if (candidateColsMap.has(col.name.toLowerCase())) continue;
    try {
      await db.execute(sql`ALTER TABLE \`Candidate\` ADD COLUMN \`${sql.raw(col.name)}\` ${sql.raw(col.type)}`);
      console.log(`✅ Successfully added column '${col.name}' to Candidate table.`);
    } catch (e: any) {
      const msg = e.message || String(e);
      if (!msg.includes('Duplicate column') && !msg.includes('already exists')) {
        console.warn(`⚠️ Candidate column fallback update warning for '${col.name}':`, msg);
      }
    }
  }

  const quickRegColumns = [
    { name: 'passportType', type: "VARCHAR(191) NULL DEFAULT 'original'" },
    { name: 'verificationStatus', type: "VARCHAR(191) NOT NULL DEFAULT 'pending'" },
    { name: 'musanedCvUrl', type: 'LONGTEXT NULL' },
    { name: 'verificationNotes', type: 'VARCHAR(191) NULL' },
    { name: 'verifiedAt', type: 'DATETIME(3) NULL' },
    { name: 'promotedAt', type: 'DATETIME(3) NULL' },
    { name: 'promotedCandidateId', type: 'VARCHAR(191) NULL' },
    { name: 'cocDocumentUrl', type: 'LONGTEXT NULL' },
    { name: 'labourId', type: 'VARCHAR(191) NULL' },
    { name: 'candidateIdImageUrl', type: 'LONGTEXT NULL' },
    { name: 'relativeIdImageUrl', type: 'LONGTEXT NULL' },
    { name: 'videoUrl', type: 'VARCHAR(500) NULL' },
    { name: 'registeredById', type: 'VARCHAR(191) NULL' },
    { name: 'languages', type: 'JSON NULL' },
    { name: 'phone', type: 'VARCHAR(191) NULL' },
    { name: 'allowVideo', type: 'TINYINT(1) NOT NULL DEFAULT 0' }
  ];

  const quickRegColsMap = await getTableColumnMap('QuickRegistration');
  for (const col of quickRegColumns) {
    if (quickRegColsMap.has(col.name.toLowerCase())) continue;
    try {
      await db.execute(sql`ALTER TABLE \`QuickRegistration\` ADD COLUMN \`${sql.raw(col.name)}\` ${sql.raw(col.type)}`);
      console.log(`✅ Successfully added column '${col.name}' to QuickRegistration table.`);
    } catch (e: any) {
      const msg = e.message || String(e);
      if (!msg.includes('Duplicate column') && !msg.includes('already exists')) {
        console.warn(`⚠️ QuickRegistration column fallback update warning for '${col.name}':`, msg);
      }
    }
  }

  // 10b. Incremental Broker column additions
  const brokerColsMap = await getTableColumnMap('Broker');
  const brokerIndexes = await getTableIndexes('Broker');
  if (!brokerColsMap.has('islocked')) {
    try {
      await db.execute(sql`ALTER TABLE \`Broker\` ADD COLUMN \`isLocked\` TINYINT(1) NOT NULL DEFAULT 0`);
      console.log(`✅ Successfully added column 'isLocked' to Broker table.`);
    } catch (_) {}
  }
  if (!brokerColsMap.has('phone')) {
    try {
      await db.execute(sql`ALTER TABLE \`Broker\` ADD COLUMN \`phone\` VARCHAR(191) NULL`);
      console.log(`✅ Successfully added column 'phone' to Broker table.`);
    } catch (_) {}
  }
  if (!brokerColsMap.has('leaderid')) {
    try {
      await db.execute(sql`ALTER TABLE \`Broker\` ADD COLUMN \`leaderId\` VARCHAR(191) NULL`);
      console.log(`✅ Successfully added column 'leaderId' to Broker table.`);
    } catch (_) {}
  }
  if (!brokerIndexes.has('broker_leaderid_idx')) {
    try {
      await db.execute(sql`ALTER TABLE \`Broker\` ADD INDEX \`Broker_leaderId_idx\` (\`leaderId\`)`);
    } catch (_) {}
  }

  // 10c. Alter QuickRegistration passportType default to original (only if different)
  if (quickRegColsMap.get('passporttype')?.Default !== 'original') {
    try {
      await db.execute(sql`ALTER TABLE \`QuickRegistration\` ALTER COLUMN \`passportType\` SET DEFAULT 'original'`);
    } catch (_) {}
  }

  // 10d. Rename Candidate.videoUrl → Youtube_URL (if old column still exists)
  if (candidateColsMap.has('videourl') && !candidateColsMap.has('youtube_url')) {
    try {
      await db.execute(sql`ALTER TABLE \`Candidate\` CHANGE COLUMN \`videoUrl\` \`Youtube_URL\` VARCHAR(191) NULL`);
      console.log(`✅ Successfully renamed Candidate column 'videoUrl' to 'Youtube_URL'.`);
    } catch (renameErr: any) {
      console.warn(`⚠️ Candidate videoUrl rename warning:`, renameErr.message || renameErr);
    }
  } else if (!candidateColsMap.has('videourl') && !candidateColsMap.has('youtube_url')) {
    try {
      await db.execute(sql`ALTER TABLE \`Candidate\` ADD COLUMN \`Youtube_URL\` VARCHAR(191) NULL`);
      console.log(`✅ Successfully added column 'Youtube_URL' to Candidate table.`);
    } catch (_) {}
  }

  // 11. Batch-migrate missing Candidate videos from QuickRegistration (avoids N+1 queries on boot)
  try {
    await db.execute(sql`
      UPDATE \`Candidate\` c
      INNER JOIN \`QuickRegistration\` q ON UPPER(TRIM(c.passportNumber)) = UPPER(TRIM(q.passportNumber))
      SET c.\`quickVideoUrl\` = q.\`videoUrl\`
      WHERE (c.\`quickVideoUrl\` IS NULL OR c.\`quickVideoUrl\` = '')
        AND q.\`videoUrl\` LIKE '/uploads%'
    `);
    await db.execute(sql`
      UPDATE \`Candidate\` c
      INNER JOIN \`QuickRegistration\` q ON UPPER(TRIM(c.passportNumber)) = UPPER(TRIM(q.passportNumber))
      SET c.\`Youtube_URL\` = q.\`videoUrl\`
      WHERE (c.\`Youtube_URL\` IS NULL OR c.\`Youtube_URL\` = '')
        AND q.\`videoUrl\` IS NOT NULL
        AND q.\`videoUrl\` != ''
        AND q.\`videoUrl\` NOT LIKE '/uploads%'
    `);
  } catch (migErr: any) {
    console.warn('⚠️ Auto-migration of existing candidate videos failed:', migErr.message || migErr);
  }

  // 12. Auto-backfill registeredById for promoted QuickRegistration records using matched Candidates
  try {
    console.log('🔄 Running auto-backfill of registeredById for QuickRegistration records...');
    const [result] = await db.execute(sql`
      UPDATE \`QuickRegistration\` q 
      INNER JOIN \`Candidate\` c ON q.passportNumber = c.passportNumber 
      SET q.registeredById = c.registeredById 
      WHERE q.registeredById IS NULL AND c.registeredById IS NOT NULL
    `);
    const backfilledCount = (result as any).affectedRows || 0;
    if (backfilledCount > 0) {
      console.log(`✅ Successfully backfilled registeredById for ${backfilledCount} QuickRegistration records!`);
    } else {
      console.log('ℹ️ No QuickRegistration records needed registeredById backfilling.');
    }
  } catch (backfillErr: any) {
    console.warn('⚠️ Auto-backfill of QuickRegistration registeredById failed:', backfillErr.message || backfillErr);
  }

  // 13. Auto-heal any QuickRegistration record with 'verified' status
  try {
    console.log('🔄 Running auto-heal for QuickRegistration records with "verified" status...');
    
    // First, heal those that have a corresponding Candidate record (mark as 'promoted')
    const [promotedResult] = await db.execute(sql`
      UPDATE \`QuickRegistration\` q
      INNER JOIN \`Candidate\` c ON q.passportNumber = c.passportNumber
      SET q.verificationStatus = 'promoted', q.promotedCandidateId = c.id
      WHERE q.verificationStatus = 'verified'
    `);
    
    // Second, heal any remaining 'verified' records that do NOT have a corresponding Candidate record (mark as 'pending')
    const [pendingResult] = await db.execute(sql`
      UPDATE \`QuickRegistration\`
      SET verificationStatus = 'pending'
      WHERE verificationStatus = 'verified'
    `);

    const healedPromoted = (promotedResult as any).affectedRows || 0;
    const healedPending = (pendingResult as any).affectedRows || 0;
    
    if (healedPromoted > 0 || healedPending > 0) {
      console.log(`✅ Healed 'verified' status for QuickRegistration: ${healedPromoted} set to 'promoted', ${healedPending} set to 'pending'.`);
    } else {
      console.log('ℹ️ No QuickRegistration records with "verified" status found.');
    }
  } catch (healErr: any) {
    console.warn('⚠️ Auto-heal of QuickRegistration "verified" status failed:', healErr.message || healErr);
  }

  // 14. Support separating data between SKY and FENERO agencies (check columns first to avoid metadata locks)
  try {
    const passportColsMap = await getTableColumnMap('Passport');
    const notifColsMap = await getTableColumnMap('Notification');

    if (!userColsInitial.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`User\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }
    if (!candidateColsMap.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`Candidate\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }
    if (!quickRegColsMap.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`QuickRegistration\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }
    if (!brokerColsMap.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`Broker\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }
    if (!brokerColsMap.has('isvip')) {
      try { await db.execute(sql`ALTER TABLE \`Broker\` ADD COLUMN \`isVip\` TINYINT(1) NOT NULL DEFAULT 0`); } catch (_) {}
    }
    if (!passportColsMap.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`Passport\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }
    if (!notifColsMap.has('major_agency')) {
      try { await db.execute(sql`ALTER TABLE \`Notification\` ADD COLUMN \`major_agency\` VARCHAR(191) NULL DEFAULT 'Sky'`); } catch (_) {}
    }

    if (brokerIndexes.has('broker_name_key')) {
      try { await db.execute(sql`ALTER TABLE \`Broker\` DROP INDEX \`Broker_name_key\``); } catch (_) {}
    }
    if (!brokerIndexes.has('broker_name_major_agency_key')) {
      try { await db.execute(sql`ALTER TABLE \`Broker\` ADD UNIQUE KEY \`Broker_name_major_agency_key\` (\`name\`, \`major_agency\`)`); } catch (_) {}
    }

    await db.execute(sql`UPDATE \`User\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);
    await db.execute(sql`UPDATE \`Candidate\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);
    await db.execute(sql`UPDATE \`QuickRegistration\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);
    await db.execute(sql`UPDATE \`Broker\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);
    await db.execute(sql`UPDATE \`Passport\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);
    await db.execute(sql`UPDATE \`Notification\` SET \`major_agency\` = 'Sky' WHERE \`major_agency\` IS NULL OR \`major_agency\` = ''`);

    console.log('✅ FENERO/SKY database segregation migrations complete.');
  } catch (segErr: any) {
    console.warn('⚠️ FENERO/SKY database segregation migrations failed:', segErr.message || segErr);
  }

  // 14b. Clean up obsolete 'daera' default & rows on Candidate / QuickRegistration
  try {
    if (candidateColsMap.get('agency')?.Default !== 'Sky') {
      await db.execute(sql`ALTER TABLE \`Candidate\` ALTER COLUMN \`agency\` SET DEFAULT 'Sky'`);
    }
    if (quickRegColsMap.get('agency')?.Default !== 'Sky') {
      await db.execute(sql`ALTER TABLE \`QuickRegistration\` ALTER COLUMN \`agency\` SET DEFAULT 'Sky'`);
    }
    await db.execute(sql`
      UPDATE \`Candidate\` c
      INNER JOIN \`GeneratedCV\` g ON g.\`candidateId\` = c.\`id\`
      SET c.\`agency\` = LOWER(REPLACE(g.\`templateId\`, 'tmpl-', ''))
      WHERE LOWER(c.\`agency\`) IN ('daera', 'daira')
    `);
    await db.execute(sql`
      UPDATE \`Candidate\`
      SET \`agency\` = NULL
      WHERE LOWER(\`agency\`) IN ('daera', 'daira')
    `);
    await db.execute(sql`
      UPDATE \`QuickRegistration\`
      SET \`agency\` = COALESCE(NULLIF(\`major_agency\`, ''), 'Sky')
      WHERE LOWER(\`agency\`) IN ('daera', 'daira')
    `);
    console.log('✅ Verified Candidate/QuickRegistration agency defaults & cleaned legacy daera values.');
  } catch (agencyCleanErr: any) {
    console.warn('⚠️ Candidate agency cleanup warning:', agencyCleanErr.message || agencyCleanErr);
  }

  // 15. Performance Indexes for Fast Search & Retrieval (only create missing indexes)
  try {
    console.log('⚡ Ensuring database performance indexes exist...');
    const indexCache = new Map<string, Set<string>>();
    const indexes = [
      { name: 'idx_candidate_major_agency_reg', table: 'Candidate', spec: '(`major_agency`, `registeredAt`)' },
      { name: 'idx_candidate_major_agency_status', table: 'Candidate', spec: '(`major_agency`, `status`)' },
      { name: 'idx_candidate_major_agency_req', table: 'Candidate', spec: '(`major_agency`, `isRequested`)' },
      { name: 'idx_candidate_major_agency_visa', table: 'Candidate', spec: '(`major_agency`, `visaSelected`)' },
      { name: 'idx_candidate_names', table: 'Candidate', spec: '(`surname`, `givenNames`)' },
      { name: 'idx_quickreg_major_agency_created', table: 'QuickRegistration', spec: '(`major_agency`, `createdAt`)' },
      { name: 'idx_generatedcv_candidate_id', table: 'GeneratedCV', spec: '(`candidateId`)' },
      { name: 'idx_invoice_candidate_id', table: 'Invoice', spec: '(`candidateId`)' },
    ];

    for (const idx of indexes) {
      if (!indexCache.has(idx.table)) {
        indexCache.set(idx.table, await getTableIndexes(idx.table));
      }
      if (indexCache.get(idx.table)!.has(idx.name.toLowerCase())) continue;
      try {
        await db.execute(sql`CREATE INDEX ${sql.raw(idx.name)} ON ${sql.raw('`' + idx.table + '`')} ${sql.raw(idx.spec)}`);
        console.log(`✅ Created index '${idx.name}' on ${idx.table}.`);
      } catch (e: any) {
        // Ignore duplicate index errors
      }
    }
  } catch (idxErr: any) {
    console.warn('⚠️ Performance index check warning:', idxErr.message || idxErr);
  }

  console.log('✅ Database self-healing complete.');
}
