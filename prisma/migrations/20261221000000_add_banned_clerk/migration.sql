-- CreateTable
CREATE TABLE "BannedClerk" (
    "clerkId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BannedClerk_pkey" PRIMARY KEY ("clerkId")
);
