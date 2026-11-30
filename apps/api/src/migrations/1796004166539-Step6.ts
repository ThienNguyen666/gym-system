import { MigrationInterface, QueryRunner } from "typeorm";

export class Step61796004166539 implements MigrationInterface {
    name = 'Step61796004166539'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "RefreshTokens"`);
        await queryRunner.query(`CREATE TABLE "AuditLogs" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "actor_id" uuid NOT NULL, "action_type" character varying NOT NULL, "target_type" character varying, "target_id" uuid, "details" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c15b035996dfae10b6e77e97f86" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_audit_created" ON "AuditLogs"  ("created_at") `);
        await queryRunner.query(`CREATE TYPE "public"."Notifications_type_enum" AS ENUM('promoted', 'class_cancelled', 'class_rescheduled', 'package_expiring', 'class_reminder')`);
        await queryRunner.query(`CREATE TABLE "Notifications" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "user_id" uuid NOT NULL, "type" "public"."Notifications_type_enum" NOT NULL, "title" character varying NOT NULL, "message" text NOT NULL, "booking_id" uuid, "is_read" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c77268afe7d3c5568da66c5bebe" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_notif_reminder_booking" ON "Notifications"  ("booking_id") WHERE "type" = 'class_reminder'`);
        await queryRunner.query(`CREATE INDEX "idx_notif_user_created" ON "Notifications"  ("user_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "Settings" ("key" character varying NOT NULL, "value" character varying NOT NULL, "updated_by" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_dfee57ae75f05154e415b87815e" PRIMARY KEY ("key"))`);
        await queryRunner.query(`ALTER TABLE "RefreshTokens" ADD "token_hash" character varying NOT NULL`);
        await queryRunner.query(`ALTER TABLE "AuditLogs" ADD CONSTRAINT "FK_5ab1fa802dddd87625e942a1c85" FOREIGN KEY ("actor_id") REFERENCES "Users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "Notifications" ADD CONSTRAINT "FK_58ecf3b94e7e8f3187e0fd21d6f" FOREIGN KEY ("user_id") REFERENCES "Users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "Notifications" ADD CONSTRAINT "FK_08a931c29241905c1dee7d4aae7" FOREIGN KEY ("booking_id") REFERENCES "Bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "Settings" ADD CONSTRAINT "FK_f19dbea408c0390d48dcf16da93" FOREIGN KEY ("updated_by") REFERENCES "Users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "Settings" DROP CONSTRAINT "FK_f19dbea408c0390d48dcf16da93"`);
        await queryRunner.query(`ALTER TABLE "Notifications" DROP CONSTRAINT "FK_08a931c29241905c1dee7d4aae7"`);
        await queryRunner.query(`ALTER TABLE "Notifications" DROP CONSTRAINT "FK_58ecf3b94e7e8f3187e0fd21d6f"`);
        await queryRunner.query(`ALTER TABLE "AuditLogs" DROP CONSTRAINT "FK_5ab1fa802dddd87625e942a1c85"`);
        await queryRunner.query(`ALTER TABLE "RefreshTokens" DROP COLUMN "token_hash"`);
        await queryRunner.query(`DROP TABLE "Settings"`);
        await queryRunner.query(`DROP INDEX "public"."idx_notif_user_created"`);
        await queryRunner.query(`DROP INDEX "public"."uq_notif_reminder_booking"`);
        await queryRunner.query(`DROP TABLE "Notifications"`);
        await queryRunner.query(`DROP TYPE "public"."Notifications_type_enum"`);
        await queryRunner.query(`DROP INDEX "public"."idx_audit_created"`);
        await queryRunner.query(`DROP TABLE "AuditLogs"`);
    }

}
