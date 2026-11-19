-- AlterEnum
ALTER TYPE "MembershipStatus" ADD VALUE 'REJECTED';

-- DropForeignKey
ALTER TABLE "HouseholdMember" DROP CONSTRAINT "HouseholdMember_userId_fkey";

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "description" TEXT;

-- AlterTable
ALTER TABLE "HouseholdMember" ALTER COLUMN "status" SET DEFAULT 'PENDING',
ALTER COLUMN "joinedAt" DROP NOT NULL,
ALTER COLUMN "joinedAt" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "HouseholdMember" ADD CONSTRAINT "HouseholdMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "HouseholdMember_one_active_owner_per_household"
ON "HouseholdMember" ("householdId")
WHERE "role" = 'OWNER' AND "status" = 'ACTIVE';
