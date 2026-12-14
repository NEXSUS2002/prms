ALTER TABLE "hospital_applications" ADD COLUMN "admin_keystore" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "wallet_keystore" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "gas_funded_at" timestamp with time zone;