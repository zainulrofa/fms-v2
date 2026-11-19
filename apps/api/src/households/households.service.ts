import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { AuthenticatedUser } from "../auth/decorators/current-user.decorator.js";
import { CreateHouseholdDto } from "./dto/create-household.dto.js";
import { UpdateHouseholdDto } from "./dto/update-household.dto.js";
import { InviteHouseholdMemberDto } from "./dto/invite-household-member.dto.js";
import { HouseholdMembersPaginationDto } from "./dto/household-members-pagination.dto.js";

@Injectable()
export class HouseholdsService {
  constructor(private readonly prisma: PrismaService) {}

  async findHouseholdMembers(
    householdId: string,
    user: AuthenticatedUser,
    pagination: HouseholdMembersPaginationDto,
  ) {
    const activeMembership = await this.prisma.householdMember.findFirst({
      where: { householdId, userId: user.id, status: "ACTIVE" },
      select: { id: true },
    });

    if (!activeMembership) {
      throw new NotFoundException("Household tidak ditemukan");
    }

    const where = { householdId, status: "ACTIVE" as const };
    const skip = (pagination.page - 1) * pagination.limit;
    const [members, total] = await Promise.all([
      this.prisma.householdMember.findMany({
        where,
        select: {
          id: true,
          role: true,
          joinedAt: true,
          createdAt: true,
          user: {
            select: { id: true, name: true, email: true },
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip,
        take: pagination.limit,
      }),
      this.prisma.householdMember.count({ where }),
    ]);

    return {
      data: members,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
      },
    };
  }

  async removeMember(
    householdId: string,
    membershipId: string,
    user: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const actorMembership = await transaction.householdMember.findFirst({
        where: { householdId, userId: user.id, status: "ACTIVE" },
        select: { role: true },
      });

      if (!actorMembership) {
        throw new NotFoundException("Household tidak ditemukan");
      }

      const targetMembership = await transaction.householdMember.findFirst({
        where: { id: membershipId, householdId, status: "ACTIVE" },
        select: {
          id: true,
          userId: true,
          role: true,
          joinedAt: true,
          createdAt: true,
        },
      });

      if (!targetMembership) {
        throw new NotFoundException("Anggota household tidak ditemukan");
      }

      if (targetMembership.userId === user.id) {
        throw new ForbiddenException("Tidak dapat menghapus keanggotaan sendiri");
      }

      if (
        targetMembership.role === "OWNER" ||
        actorMembership.role === "MEMBER" ||
        (actorMembership.role === "ADMIN" && targetMembership.role !== "MEMBER")
      ) {
        throw new ForbiddenException(
          "Role Anda tidak memiliki izin untuk menghapus anggota ini",
        );
      }

      const update = await transaction.householdMember.updateMany({
        where: {
          id: membershipId,
          householdId,
          userId: targetMembership.userId,
          role: targetMembership.role,
          status: "ACTIVE",
        },
        data: { status: "REMOVED" },
      });

      if (update.count !== 1) {
        throw new NotFoundException("Anggota household tidak ditemukan");
      }

      return {
        id: targetMembership.id,
        householdId,
        role: targetMembership.role,
        status: "REMOVED" as const,
        joinedAt: targetMembership.joinedAt,
        createdAt: targetMembership.createdAt,
      };
    });
  }

  async findMyInvitations(user: AuthenticatedUser) {
    return this.prisma.householdMember.findMany({
      where: { userId: user.id, status: "PENDING" },
      select: {
        id: true,
        status: true,
        role: true,
        createdAt: true,
        household: {
          select: { id: true, name: true, description: true },
        },
      },
      orderBy: { createdAt: "asc" },
    });
  }

  async acceptInvitation(membershipId: string, user: AuthenticatedUser) {
    return this.updateInvitationStatus(membershipId, user, "ACTIVE", new Date());
  }

  async rejectInvitation(membershipId: string, user: AuthenticatedUser) {
    return this.updateInvitationStatus(membershipId, user, "REJECTED", null);
  }

  private async updateInvitationStatus(
    membershipId: string,
    user: AuthenticatedUser,
    status: "ACTIVE" | "REJECTED",
    joinedAt: Date | null,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const update = await transaction.householdMember.updateMany({
        where: {
          id: membershipId,
          userId: user.id,
          status: "PENDING",
        },
        data: { status, joinedAt },
      });

      if (update.count !== 1) {
        throw new NotFoundException("Undangan tidak ditemukan");
      }

      const membership = await transaction.householdMember.findFirst({
        where: { id: membershipId, userId: user.id, status },
        select: {
          id: true,
          householdId: true,
          role: true,
          status: true,
          joinedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (!membership) {
        throw new NotFoundException("Undangan tidak ditemukan");
      }

      return membership;
    });
  }

  async findMyHouseholds(user: AuthenticatedUser) {
    const memberships = await this.prisma.householdMember.findMany({
      where: { userId: user.id, status: "ACTIVE" },
      select: {
        role: true,
        joinedAt: true,
        household: {
          select: {
            id: true,
            name: true,
            description: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return memberships.map(({ household, role, joinedAt }) => ({
      ...household,
      role,
      joinedAt,
    }));
  }

  async findHousehold(householdId: string, user: AuthenticatedUser) {
    const membership = await this.prisma.householdMember.findFirst({
      where: {
        householdId,
        userId: user.id,
        status: "ACTIVE",
      },
      select: {
        role: true,
        joinedAt: true,
        household: {
          select: {
            id: true,
            name: true,
            description: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!membership) {
      throw new NotFoundException("Household tidak ditemukan");
    }

    return {
      ...membership.household,
      role: membership.role,
      joinedAt: membership.joinedAt,
    };
  }

  async update(
    householdId: string,
    dto: UpdateHouseholdDto,
    user: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const membership = await transaction.householdMember.findFirst({
        where: {
          householdId,
          userId: user.id,
          status: "ACTIVE",
        },
        select: {
          role: true,
          joinedAt: true,
        },
      });

      if (!membership) {
        throw new NotFoundException("Household tidak ditemukan");
      }

      if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
        throw new ForbiddenException(
          "Hanya OWNER atau ADMIN yang dapat mengubah household",
        );
      }

      const data: { name?: string; description?: string | null } = {};
      if (dto.name !== undefined) {
        data.name = dto.name.trim();
      }
      if (dto.description !== undefined) {
        data.description =
          typeof dto.description === "string"
            ? dto.description.trim()
            : dto.description;
      }

      const household = await transaction.household.update({
        where: { id: householdId },
        data,
        select: {
          id: true,
          name: true,
          description: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      return {
        ...household,
        role: membership.role,
        joinedAt: membership.joinedAt,
      };
    });
  }

  async inviteMember(
    householdId: string,
    dto: InviteHouseholdMemberDto,
    user: AuthenticatedUser,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const inviterMembership =
          await transaction.householdMember.findFirst({
            where: {
              householdId,
              userId: user.id,
              status: "ACTIVE",
            },
            select: { role: true },
          });

        if (!inviterMembership) {
          throw new NotFoundException("Household tidak ditemukan");
        }

        if (
          inviterMembership.role !== "OWNER" &&
          inviterMembership.role !== "ADMIN"
        ) {
          throw new ForbiddenException(
            "Hanya OWNER atau ADMIN yang dapat mengundang anggota",
          );
        }

        const targetUser = await transaction.user.findUnique({
          where: { email: dto.email.trim().toLowerCase() },
          select: { id: true },
        });

        if (!targetUser) {
          throw new NotFoundException("User tidak ditemukan");
        }

        if (targetUser.id === user.id) {
          throw new ConflictException("Tidak dapat mengundang diri sendiri");
        }

        const existingMembership =
          await transaction.householdMember.findUnique({
            where: {
              householdId_userId: { householdId, userId: targetUser.id },
            },
            select: { id: true, status: true },
          });

        if (
          existingMembership?.status === "ACTIVE" ||
          existingMembership?.status === "PENDING"
        ) {
          throw new ConflictException("User sudah menjadi anggota atau diundang");
        }

        const membership = existingMembership
          ? await transaction.householdMember.update({
              where: { id: existingMembership.id },
              data: { role: "MEMBER", status: "PENDING", joinedAt: null },
              select: {
                householdId: true,
                role: true,
                status: true,
                joinedAt: true,
              },
            })
          : await transaction.householdMember.create({
              data: {
                householdId,
                userId: targetUser.id,
                role: "MEMBER",
                status: "PENDING",
                joinedAt: null,
              },
              select: {
                householdId: true,
                role: true,
                status: true,
                joinedAt: true,
              },
            });

        return membership;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("User sudah menjadi anggota atau diundang");
      }

      throw error;
    }
  }

  async create(dto: CreateHouseholdDto, user: AuthenticatedUser) {
    const description =
      typeof dto.description === "string"
        ? dto.description.trim()
        : dto.description;
    const joinedAt = new Date();

    return this.prisma.$transaction(async (transaction) => {
      const household = await transaction.household.create({
        data: {
          name: dto.name.trim(),
          description,
          createdById: user.id,
        },
      });

      const membership = await transaction.householdMember.create({
        data: {
          householdId: household.id,
          userId: user.id,
          role: "OWNER",
          status: "ACTIVE",
          joinedAt,
        },
      });

      return { household, membership };
    });
  }
}
