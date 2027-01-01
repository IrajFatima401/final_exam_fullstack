import { MigrationInterface, QueryRunner } from "typeorm";
import { readFileSync } from "node:fs";

export class InitialPostmarkSchema1767225600001 implements MigrationInterface {
  name = "InitialPostmarkSchema1767225600001";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const sql = readFileSync("ops/schema.sql", "utf8");
    await queryRunner.query(sql);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS appeal_prediction;
      DROP TABLE IF EXISTS fencing_audit;
      DROP TABLE IF EXISTS permit_job;
      DROP TABLE IF EXISTS quarantine_message;
      DROP TABLE IF EXISTS command_receipt;
      DROP TABLE IF EXISTS session_record;
      DROP TABLE IF EXISTS charter_rejected_edit;
      DROP TABLE IF EXISTS charter_revision;
      DROP TABLE IF EXISTS bulletin;
      DROP TABLE IF EXISTS dispatch;
      DROP TABLE IF EXISTS margin_note;
      DROP TABLE IF EXISTS decision;
      DROP TABLE IF EXISTS hearing;
    `);
  }
}

export class UpgradePublishedHearings1767225600002 implements MigrationInterface {
  name = "UpgradePublishedHearings1767225600002";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const sql = readFileSync(
      "ops/migrations/002_upgrade_existing_published_hearings.sql",
      "utf8",
    )
      .replace(/^BEGIN;/m, "")
      .replace(/^COMMIT;/m, "");
    await queryRunner.query(sql);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE IF EXISTS appeal_prediction;
      DROP TABLE IF EXISTS fencing_audit;
      DROP TABLE IF EXISTS permit_job;
      DROP TABLE IF EXISTS quarantine_message;
      DROP TABLE IF EXISTS command_receipt;
      DROP TABLE IF EXISTS session_record;
      DROP TABLE IF EXISTS charter_rejected_edit;
      DROP TABLE IF EXISTS charter_revision;
    `);
  }
}
