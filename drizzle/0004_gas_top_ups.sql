CREATE TABLE "gas_top_ups" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"wallet" text NOT NULL,
	"amount_wei" text NOT NULL,
	"tx_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gas_top_ups" ADD CONSTRAINT "gas_top_ups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gas_top_ups_created" ON "gas_top_ups" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "gas_top_ups_user" ON "gas_top_ups" USING btree ("user_id","created_at");