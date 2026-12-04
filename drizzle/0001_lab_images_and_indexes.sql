CREATE TABLE "lab_images" (
	"id" text PRIMARY KEY NOT NULL,
	"result_id" text NOT NULL,
	"position" integer NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"payload" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lab_images" ADD CONSTRAINT "lab_images_result_id_lab_results_id_fk" FOREIGN KEY ("result_id") REFERENCES "public"."lab_results"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lab_images_result_position" ON "lab_images" USING btree ("result_id","position");--> statement-breakpoint
CREATE INDEX "access_grants_patient" ON "access_grants" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "access_grants_practitioner" ON "access_grants" USING btree ("practitioner_id");--> statement-breakpoint
CREATE INDEX "admissions_patient" ON "admissions" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "admissions_ward" ON "admissions" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "clinical_records_patient_seq" ON "clinical_records" USING btree ("patient_id","seq");--> statement-breakpoint
CREATE INDEX "lab_requests_patient" ON "lab_requests" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "lab_requests_department" ON "lab_requests" USING btree ("department_id","status");--> statement-breakpoint
CREATE INDEX "lab_requests_physician" ON "lab_requests" USING btree ("ordering_physician_id");--> statement-breakpoint
CREATE INDEX "lab_results_technician" ON "lab_results" USING btree ("technician_id");