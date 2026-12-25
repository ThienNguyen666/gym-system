import { MigrationInterface, QueryRunner } from "typeorm";

export class Step91798117060411 implements MigrationInterface {
    name = 'Step91798117060411'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."idx_chat_member_created"`);
        await queryRunner.query(`CREATE TABLE "BodyMetrics" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "member_id" uuid NOT NULL, "weight_kg" double precision, "height_cm" double precision, "body_fat_percent" double precision, "recorded_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_f91e5984e0c95bc8e3dae16b266" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_8c24ea8f93cc2083c4b8f9b9ed" ON "BodyMetrics"  ("member_id", "recorded_at") `);
        await queryRunner.query(`CREATE TABLE "TrainerAssignments" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "member_id" uuid NOT NULL, "trainer_id" uuid NOT NULL, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7e931d979f7eeb998b9b0f1fcec" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE UNIQUE INDEX "uq_assignment_active_member" ON "TrainerAssignments"  ("member_id") WHERE "is_active"`);
        await queryRunner.query(`CREATE TABLE "TrainingPlans" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "member_id" uuid NOT NULL, "trainer_id" uuid NOT NULL, "content" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_5580895a4a47c59ad4c8699f153" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_6462f9b89134e5d41eafd5c84b" ON "TrainingPlans"  ("member_id", "created_at") `);
        await queryRunner.query(`CREATE TABLE "NutritionNotes" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "member_id" uuid NOT NULL, "trainer_id" uuid NOT NULL, "content" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_c9025cf765b0f1b809333c69836" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_8b9d735d271bcd1e6d34ea3e54" ON "NutritionNotes"  ("member_id", "created_at") `);
        // tin nhắn cũ: gom mỗi hội viên vào một phiên trước khi đặt NOT NULL
        await queryRunner.query(`ALTER TABLE "ChatMessages" ADD "session_id" uuid`);
        await queryRunner.query(`UPDATE "ChatMessages" SET "session_id" = "member_id"`);
        await queryRunner.query(`ALTER TABLE "ChatMessages" ALTER COLUMN "session_id" SET NOT NULL`);
        await queryRunner.query(`CREATE INDEX "idx_chat_member_session_created" ON "ChatMessages"  ("member_id", "session_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "BodyMetrics" ADD CONSTRAINT "FK_92fdf80ae65b1970cfdd98407ed" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "TrainerAssignments" ADD CONSTRAINT "FK_6c18d0777ba1139218cd2c2748a" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "TrainerAssignments" ADD CONSTRAINT "FK_bf7f9b77424b143992116d73cb3" FOREIGN KEY ("trainer_id") REFERENCES "TrainerProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "TrainingPlans" ADD CONSTRAINT "FK_5da1e9b437396b5d1b1264e2a5c" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "TrainingPlans" ADD CONSTRAINT "FK_b736a97754445f4b05b7e54af77" FOREIGN KEY ("trainer_id") REFERENCES "TrainerProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "NutritionNotes" ADD CONSTRAINT "FK_bedbd3dbb4eee93a5e10c8c1f70" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "NutritionNotes" ADD CONSTRAINT "FK_fa708dc1c704277671abbc384e7" FOREIGN KEY ("trainer_id") REFERENCES "TrainerProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "NutritionNotes" DROP CONSTRAINT "FK_fa708dc1c704277671abbc384e7"`);
        await queryRunner.query(`ALTER TABLE "NutritionNotes" DROP CONSTRAINT "FK_bedbd3dbb4eee93a5e10c8c1f70"`);
        await queryRunner.query(`ALTER TABLE "TrainingPlans" DROP CONSTRAINT "FK_b736a97754445f4b05b7e54af77"`);
        await queryRunner.query(`ALTER TABLE "TrainingPlans" DROP CONSTRAINT "FK_5da1e9b437396b5d1b1264e2a5c"`);
        await queryRunner.query(`ALTER TABLE "TrainerAssignments" DROP CONSTRAINT "FK_bf7f9b77424b143992116d73cb3"`);
        await queryRunner.query(`ALTER TABLE "TrainerAssignments" DROP CONSTRAINT "FK_6c18d0777ba1139218cd2c2748a"`);
        await queryRunner.query(`ALTER TABLE "BodyMetrics" DROP CONSTRAINT "FK_92fdf80ae65b1970cfdd98407ed"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_member_session_created"`);
        await queryRunner.query(`ALTER TABLE "ChatMessages" DROP COLUMN "session_id"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_8b9d735d271bcd1e6d34ea3e54"`);
        await queryRunner.query(`DROP TABLE "NutritionNotes"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6462f9b89134e5d41eafd5c84b"`);
        await queryRunner.query(`DROP TABLE "TrainingPlans"`);
        await queryRunner.query(`DROP INDEX "public"."uq_assignment_active_member"`);
        await queryRunner.query(`DROP TABLE "TrainerAssignments"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_8c24ea8f93cc2083c4b8f9b9ed"`);
        await queryRunner.query(`DROP TABLE "BodyMetrics"`);
        await queryRunner.query(`CREATE INDEX "idx_chat_member_created" ON "ChatMessages" USING btree ("member_id", "created_at") `);
    }

}
