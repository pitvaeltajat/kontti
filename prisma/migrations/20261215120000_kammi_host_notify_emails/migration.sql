-- Recipients for new-booking / cancellation notices. Empty = KAMMI_HOST_EMAIL fallback.
ALTER TABLE "KammiSettings" ADD COLUMN "hostNotifyEmails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
