DROP INDEX "metric_samples_scope_idx";--> statement-breakpoint
CREATE INDEX "metric_samples_metric_idx" ON "metric_samples" USING btree ("metric","kind","recorded_at");