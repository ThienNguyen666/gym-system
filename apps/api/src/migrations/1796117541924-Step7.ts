import { MigrationInterface, QueryRunner } from "typeorm";

export class Step71796117541924 implements MigrationInterface {
    name = 'Step71796117541924'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "MemberFeatures" ("member_id" uuid NOT NULL, "no_show_rate_recent" double precision NOT NULL, "cancellation_rate_30d" double precision NOT NULL, "days_since_last_checkin" double precision NOT NULL, "sessions_remaining_ratio" double precision NOT NULL, "membership_tenure_days" integer NOT NULL, "prior_bookings" integer NOT NULL, "computed_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_7c40ab16adf84cd7266c99261a3" PRIMARY KEY ("member_id"))`);
        await queryRunner.query(`CREATE TYPE "public"."NoShowPredictions_approach_enum" AS ENUM('rule_based', 'learned_model')`);
        await queryRunner.query(`CREATE TABLE "NoShowPredictions" ("id" uuid NOT NULL DEFAULT gen_random_uuid(), "booking_id" uuid NOT NULL, "approach" "public"."NoShowPredictions_approach_enum" NOT NULL, "risk_score" double precision NOT NULL, "is_cold_start" boolean NOT NULL, "model_version" character varying NOT NULL, "scored_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7bbf197387482d849101daf2b97" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "idx_noshow_booking_approach_scored" ON "NoShowPredictions"  ("booking_id", "approach", "scored_at") `);
        await queryRunner.query(`ALTER TABLE "MemberFeatures" ADD CONSTRAINT "FK_7c40ab16adf84cd7266c99261a3" FOREIGN KEY ("member_id") REFERENCES "MemberProfiles"("user_id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "NoShowPredictions" ADD CONSTRAINT "FK_802e3d1602fb625fa031358d7ac" FOREIGN KEY ("booking_id") REFERENCES "Bookings"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "NoShowPredictions" DROP CONSTRAINT "FK_802e3d1602fb625fa031358d7ac"`);
        await queryRunner.query(`ALTER TABLE "MemberFeatures" DROP CONSTRAINT "FK_7c40ab16adf84cd7266c99261a3"`);
        await queryRunner.query(`DROP INDEX "public"."idx_noshow_booking_approach_scored"`);
        await queryRunner.query(`DROP TABLE "NoShowPredictions"`);
        await queryRunner.query(`DROP TYPE "public"."NoShowPredictions_approach_enum"`);
        await queryRunner.query(`DROP TABLE "MemberFeatures"`);
    }

}
