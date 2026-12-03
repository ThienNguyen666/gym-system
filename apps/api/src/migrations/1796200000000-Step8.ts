import { MigrationInterface, QueryRunner } from "typeorm";

export class Step81796200000000 implements MigrationInterface {
    name = 'Step81796200000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."ChatMessages_role_enum" AS ENUM('user', 'assistant')`);
        await queryRunner.query(`CREATE TABLE "ChatMessages" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "member_id" uuid NOT NULL, "role" "public"."ChatMessages_role_enum" NOT NULL, "content" text NOT NULL, "tools_used" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_ChatMessages_id" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_chat_member_created" ON "ChatMessages"  ("member_id", "created_at") `);
        await queryRunner.query(`ALTER TABLE "ChatMessages" ADD CONSTRAINT "FK_ChatMessages_member" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "ChatMessages" DROP CONSTRAINT "FK_ChatMessages_member"`);
        await queryRunner.query(`DROP INDEX "public"."idx_chat_member_created"`);
        await queryRunner.query(`DROP TABLE "ChatMessages"`);
        await queryRunner.query(`DROP TYPE "public"."ChatMessages_role_enum"`);
    }
}
