import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { Test, TestingModule } from "@nestjs/testing";
import { validate } from "class-validator";
import { Prisma } from "../generated/prisma/client.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "../auth/decorators/current-user.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { HouseholdsService } from "./households.service.js";
import { UpdateHouseholdDto } from "./dto/update-household.dto.js";
import { HouseholdMembersPaginationDto } from "./dto/household-members-pagination.dto.js";

describe("HouseholdsService.create", () => {
  let service: HouseholdsService;
  let householdCreate: ReturnType<typeof vi.fn>;
  let membershipCreate: ReturnType<typeof vi.fn>;
  let membershipFindMany: ReturnType<typeof vi.fn>;
  let membershipCount: ReturnType<typeof vi.fn>;
  let membershipFindFirst: ReturnType<typeof vi.fn>;
  let membershipFindUnique: ReturnType<typeof vi.fn>;
  let membershipUpdate: ReturnType<typeof vi.fn>;
  let membershipUpdateMany: ReturnType<typeof vi.fn>;
  let targetUserFindUnique: ReturnType<typeof vi.fn>;
  let householdUpdate: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;

  const user: AuthenticatedUser = {
    id: "user-1",
    email: "rofa@example.com",
  };

  const household = {
    id: "household-1",
    name: "Keluarga Rofa",
    description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
    createdById: user.id,
    createdAt: new Date("2026-11-19T00:00:00.000Z"),
    updatedAt: new Date("2026-11-19T00:00:00.000Z"),
  };

  beforeEach(async () => {
    householdCreate = vi.fn().mockResolvedValue(household);
    membershipCreate = vi.fn().mockResolvedValue({
      id: "membership-1",
      householdId: household.id,
      userId: user.id,
      role: "OWNER",
      status: "ACTIVE",
      joinedAt: new Date("2026-11-19T00:00:00.000Z"),
    });
    membershipFindMany = vi.fn().mockResolvedValue([]);
    membershipCount = vi.fn().mockResolvedValue(0);
    membershipFindFirst = vi.fn().mockResolvedValue(null);
    membershipFindUnique = vi.fn().mockResolvedValue(null);
    membershipUpdate = vi.fn();
    membershipUpdateMany = vi.fn();
    targetUserFindUnique = vi.fn().mockResolvedValue({ id: "user-2" });
    householdUpdate = vi.fn().mockResolvedValue(household);
    transaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
      callback({
        householdMember: {
          create: membershipCreate,
          findFirst: membershipFindFirst,
          findUnique: membershipFindUnique,
          update: membershipUpdate,
          updateMany: membershipUpdateMany,
        },
        user: { findUnique: targetUserFindUnique },
        household: {
          create: householdCreate,
          update: householdUpdate,
        },
      }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HouseholdsService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: transaction,
            householdMember: {
              findMany: membershipFindMany,
              findFirst: membershipFindFirst,
              count: membershipCount,
            },
          },
        },
      ],
    }).compile();

    service = module.get(HouseholdsService);
  });

  it("berhasil membuat household dan membership dalam transaksi", async () => {
    const result = await service.create(
      {
        name: "Keluarga Rofa",
        description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
      },
      user,
    );

    expect(result).toEqual({
      household,
      membership: expect.objectContaining({ role: "OWNER", status: "ACTIVE" }),
    });
    expect(result.household).not.toHaveProperty("passwordHash");
    expect(result.membership).not.toHaveProperty("passwordHash");
  });

  it("melakukan trim pada nama household sebelum disimpan", async () => {
    await service.create({ name: "  Keluarga Rofa  " }, user);

    expect(householdCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: "Keluarga Rofa" }),
    });
  });

  it("melakukan trim pada deskripsi sebelum disimpan", async () => {
    await service.create(
      { name: "Keluarga Rofa", description: "  Rumah tangga Rofa  " },
      user,
    );

    expect(householdCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: "Rumah tangga Rofa" }),
    });
  });

  it("menyimpan deskripsi undefined jika tidak diberikan", async () => {
    await service.create({ name: "Keluarga Rofa" }, user);

    expect(householdCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: undefined }),
    });
  });

  it("mempertahankan deskripsi null", async () => {
    await service.create({ name: "Keluarga Rofa", description: null }, user);

    expect(householdCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ description: null }),
    });
  });

  it("membuat membership dengan role OWNER dan status ACTIVE", async () => {
    await service.create({ name: "Keluarga Rofa" }, user);

    expect(membershipCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        householdId: household.id,
        userId: user.id,
        role: "OWNER",
        status: "ACTIVE",
        joinedAt: expect.any(Date),
      }),
    });
  });

  it("menjalankan callback transaksi", async () => {
    await service.create({ name: "Keluarga Rofa" }, user);

    expect(transaction).toHaveBeenCalledOnce();
    expect(householdCreate).toHaveBeenCalledOnce();
    expect(membershipCreate).toHaveBeenCalledOnce();
  });

  it("meneruskan error jika transaksi gagal", async () => {
    const error = new Error("Transaksi household gagal");
    transaction.mockRejectedValue(error);

    await expect(
      service.create({ name: "Keluarga Rofa" }, user),
    ).rejects.toBe(error);
  });

  it("menggunakan transaction client yang sama untuk kedua operasi", async () => {
    let providedClient: unknown;
    let householdClient: unknown;
    let membershipClient: unknown;
    transaction.mockImplementation(async (callback) => {
      providedClient = {
        household: {
          create: (...args: unknown[]) => {
            householdClient = providedClient;
            return householdCreate(...args);
          },
        },
        householdMember: {
          create: (...args: unknown[]) => {
            membershipClient = providedClient;
            return membershipCreate(...args);
          },
        },
      };
      return callback(providedClient);
    });

    await service.create({ name: "Keluarga Rofa" }, user);

    expect(householdClient).toBe(membershipClient);
    expect(householdClient).toBe(providedClient);
  });

  it("mengizinkan user yang sama membuat beberapa household", async () => {
    householdCreate
      .mockResolvedValueOnce({ ...household, id: "household-1" })
      .mockResolvedValueOnce({ ...household, id: "household-2" });

    await service.create({ name: "Keluarga Rofa" }, user);
    const second = await service.create({ name: "Rumah Kedua Rofa" }, user);

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(householdCreate).toHaveBeenCalledTimes(2);
    expect(second.household.id).toBe("household-2");
  });

  describe("removeMember", () => {
    const householdId = "household-1";
    const membershipId = "membership-target";
    const joinedAt = new Date("2026-11-19T10:00:00.000Z");
    const createdAt = new Date("2026-11-18T10:00:00.000Z");

    const prepareRemoval = (actorRole: string, targetRole: string) => {
      membershipFindFirst
        .mockResolvedValueOnce({ role: actorRole })
        .mockResolvedValueOnce({
          id: membershipId,
          userId: "user-target",
          role: targetRole,
          joinedAt,
          createdAt,
        });
      membershipUpdateMany.mockResolvedValue({ count: 1 });
    };

    it.each([
      ["OWNER", "ADMIN"],
      ["OWNER", "MEMBER"],
      ["ADMIN", "MEMBER"],
    ])("%s berhasil menghapus role %s", async (actorRole, targetRole) => {
      prepareRemoval(actorRole, targetRole);

      const result = await service.removeMember(householdId, membershipId, user);

      expect(result).toEqual({
        id: membershipId,
        householdId,
        role: targetRole,
        status: "REMOVED",
        joinedAt,
        createdAt,
      });
    });

    it.each([
      ["MEMBER", "MEMBER"],
      ["ADMIN", "ADMIN"],
      ["ADMIN", "OWNER"],
      ["OWNER", "OWNER"],
    ])("menolak %s menghapus role %s", async (actorRole, targetRole) => {
      prepareRemoval(actorRole, targetRole);

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(membershipUpdateMany).not.toHaveBeenCalled();
    });

    it("melarang pengguna menghapus membership miliknya sendiri", async () => {
      membershipFindFirst
        .mockResolvedValueOnce({ role: "OWNER" })
        .mockResolvedValueOnce({
          id: membershipId,
          userId: user.id,
          role: "OWNER",
          joinedAt,
          createdAt,
        });

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(membershipUpdateMany).not.toHaveBeenCalled();
    });

    it("mengembalikan 404 jika pelaku tidak memiliki membership ACTIVE", async () => {
      membershipFindFirst.mockResolvedValueOnce(null);

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipFindFirst).toHaveBeenCalledOnce();
      expect(membershipUpdateMany).not.toHaveBeenCalled();
    });

    it("mengembalikan 404 jika target tidak ditemukan pada household", async () => {
      membershipFindFirst
        .mockResolvedValueOnce({ role: "OWNER" })
        .mockResolvedValueOnce(null);

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipUpdateMany).not.toHaveBeenCalled();
    });

    it("membatasi pencarian target pada household dan status ACTIVE", async () => {
      prepareRemoval("OWNER", "MEMBER");

      await service.removeMember(householdId, membershipId, user);

      expect(membershipFindFirst).toHaveBeenNthCalledWith(1, {
        where: { householdId, userId: user.id, status: "ACTIVE" },
        select: { role: true },
      });
      expect(membershipFindFirst).toHaveBeenNthCalledWith(2, {
        where: { id: membershipId, householdId, status: "ACTIVE" },
        select: {
          id: true,
          userId: true,
          role: true,
          joinedAt: true,
          createdAt: true,
        },
      });
    });

    it.each(["PENDING", "REJECTED", "REMOVED"])(
      "tidak menghapus target dengan status %s",
      async () => {
        membershipFindFirst
          .mockResolvedValueOnce({ role: "OWNER" })
          .mockResolvedValueOnce(null);

        await expect(
          service.removeMember(householdId, membershipId, user),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(membershipUpdateMany).not.toHaveBeenCalled();
      },
    );

    it("mengubah hanya status melalui conditional update", async () => {
      prepareRemoval("OWNER", "MEMBER");

      await service.removeMember(householdId, membershipId, user);

      expect(membershipUpdateMany).toHaveBeenCalledWith({
        where: {
          id: membershipId,
          householdId,
          userId: "user-target",
          role: "MEMBER",
          status: "ACTIVE",
        },
        data: { status: "REMOVED" },
      });
    });

    it("mempertahankan joinedAt, role, userId, householdId, dan createdAt", async () => {
      prepareRemoval("OWNER", "MEMBER");

      const result = await service.removeMember(householdId, membershipId, user);

      const updateData = membershipUpdateMany.mock.calls[0][0].data;
      expect(updateData).toEqual({ status: "REMOVED" });
      expect(result).toMatchObject({
        id: membershipId,
        householdId,
        role: "MEMBER",
        joinedAt,
        createdAt,
      });
      expect(result).not.toHaveProperty("userId");
      expect(result).not.toHaveProperty("passwordHash");
    });

    it("tidak mengubah target jika kondisi ACTIVE berubah sebelum update", async () => {
      prepareRemoval("OWNER", "MEMBER");
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("menjalankan pemeriksaan dan conditional update dalam satu transaksi", async () => {
      prepareRemoval("OWNER", "MEMBER");

      await service.removeMember(householdId, membershipId, user);

      expect(transaction).toHaveBeenCalledOnce();
      expect(membershipFindFirst).toHaveBeenCalledTimes(2);
      expect(membershipUpdateMany).toHaveBeenCalledOnce();
    });

    it("meneruskan error update dan menggagalkan transaksi", async () => {
      prepareRemoval("OWNER", "MEMBER");
      const error = new Error("Pembaruan membership gagal");
      membershipUpdateMany.mockRejectedValue(error);

      await expect(
        service.removeMember(householdId, membershipId, user),
      ).rejects.toBe(error);
      expect(transaction).toHaveBeenCalledOnce();
    });
  });

  describe("findHouseholdMembers", () => {
    const householdId = "household-1";
    const pagination = { page: 1, limit: 20 };
    const activeUser = { id: "user-1" };

    beforeEach(() => {
      membershipFindFirst.mockResolvedValue(activeUser);
      membershipFindMany.mockResolvedValue([
        {
          id: "membership-1",
          role: "OWNER",
          joinedAt: new Date("2026-11-19T10:00:00.000Z"),
          createdAt: new Date("2026-11-19T10:00:00.000Z"),
          user: {
            id: "user-1",
            name: "Rofa",
            email: "rofa@example.com",
          },
        },
      ]);
      membershipCount.mockResolvedValue(1);
    });

    it.each(["OWNER", "ADMIN", "MEMBER"])(
      "%s dapat melihat daftar anggota ketika membership ACTIVE",
      async () => {
        const result = await service.findHouseholdMembers(
          householdId,
          user,
          pagination,
        );

        expect(result.data).toHaveLength(1);
      },
    );

    it("menolak user tanpa membership ACTIVE dengan NotFoundException", async () => {
      membershipFindFirst.mockResolvedValue(null);

      await expect(
        service.findHouseholdMembers(householdId, user, pagination),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipFindMany).not.toHaveBeenCalled();
      expect(membershipCount).not.toHaveBeenCalled();
    });

    it("memfilter daftar dan total hanya pada anggota ACTIVE household tersebut", async () => {
      await service.findHouseholdMembers(householdId, user, pagination);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { householdId, status: "ACTIVE" },
        }),
      );
      expect(membershipCount).toHaveBeenCalledWith({
        where: { householdId, status: "ACTIVE" },
      });
    });

    it("memilih field user secara terbatas tanpa password atau hash", async () => {
      await service.findHouseholdMembers(householdId, user, pagination);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: {
            id: true,
            role: true,
            joinedAt: true,
            createdAt: true,
            user: { select: { id: true, name: true, email: true } },
          },
        }),
      );
    });

    it("menggunakan pagination default page 1 dan limit 20", async () => {
      await service.findHouseholdMembers(householdId, user, pagination);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 20 }),
      );
    });

    it("menghitung skip dan take sesuai page dan limit", async () => {
      await service.findHouseholdMembers(householdId, user, {
        page: 3,
        limit: 10,
      });

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 20, take: 10 }),
      );
    });

    it("menggunakan urutan createdAt dan id secara ascending", async () => {
      await service.findHouseholdMembers(householdId, user, pagination);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        }),
      );
    });

    it("menghitung totalPages dan mempertahankan struktur response", async () => {
      membershipCount.mockResolvedValue(35);

      const result = await service.findHouseholdMembers(
        householdId,
        user,
        pagination,
      );

      expect(result.pagination).toEqual({
        page: 1,
        limit: 20,
        total: 35,
        totalPages: 2,
      });
      expect(result.data[0].user).toEqual({
        id: "user-1",
        name: "Rofa",
        email: "rofa@example.com",
      });
      expect(result.data[0]).not.toHaveProperty("passwordHash");
    });

    it("menghasilkan data kosong dan totalPages nol tanpa anggota aktif", async () => {
      membershipFindMany.mockResolvedValue([]);
      membershipCount.mockResolvedValue(0);

      const result = await service.findHouseholdMembers(
        householdId,
        user,
        pagination,
      );

      expect(result).toEqual({
        data: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      });
    });

    it("meneruskan error Prisma dari query anggota", async () => {
      const error = new Error("Gagal mengambil anggota");
      membershipFindMany.mockRejectedValue(error);

      await expect(
        service.findHouseholdMembers(householdId, user, pagination),
      ).rejects.toBe(error);
    });
  });

  describe("validasi HouseholdMembersPaginationDto", () => {
    const validasi = async (query: object) =>
      validate(plainToInstance(HouseholdMembersPaginationDto, query), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });

    it("menggunakan page 1 dan limit 20 jika tidak diberikan", async () => {
      const dto = plainToInstance(HouseholdMembersPaginationDto, {});

      expect(dto.page).toBe(1);
      expect(dto.limit).toBe(20);
      expect(await validate(dto)).toHaveLength(0);
    });

    it("menerima page dan limit valid", async () => {
      const dto = plainToInstance(HouseholdMembersPaginationDto, {
        page: "2",
        limit: "50",
      });

      expect(dto.page).toBe(2);
      expect(dto.limit).toBe(50);
      expect(await validate(dto)).toHaveLength(0);
    });

    it.each([
      { page: "0" },
      { page: "-1" },
      { limit: "0" },
      { limit: "-1" },
      { limit: "101" },
      { page: "abc" },
      { limit: "abc" },
    ])("menolak parameter pagination tidak valid: %o", async (query) => {
      expect(await validasi(query)).not.toHaveLength(0);
    });
  });

  describe("acceptInvitation", () => {
    const membershipId = "membership-1";
    const joinedAt = new Date("2026-11-19T00:00:00.000Z");
    const activeMembership = {
      id: membershipId,
      householdId: "household-1",
      role: "MEMBER",
      status: "ACTIVE",
      joinedAt,
      createdAt: joinedAt,
      updatedAt: joinedAt,
    };

    beforeEach(() => {
      membershipUpdateMany.mockResolvedValue({ count: 1 });
      membershipFindFirst.mockResolvedValue(activeMembership);
    });

    it("menerima undangan PENDING milik user", async () => {
      await expect(service.acceptInvitation(membershipId, user)).resolves.toEqual(
        activeMembership,
      );
    });

    it("mengubah status menjadi ACTIVE dan mengisi joinedAt", async () => {
      await service.acceptInvitation(membershipId, user);

      expect(membershipUpdateMany).toHaveBeenCalledWith({
        where: { id: membershipId, userId: user.id, status: "PENDING" },
        data: { status: "ACTIVE", joinedAt: expect.any(Date) },
      });
    });

    it("mempertahankan role tanpa mengubah userId atau householdId", async () => {
      await service.acceptInvitation(membershipId, user);

      const updateData = membershipUpdateMany.mock.calls[0][0].data;
      expect(updateData).toEqual({ status: "ACTIVE", joinedAt: expect.any(Date) });
      expect(updateData).not.toHaveProperty("role");
      expect(updateData).not.toHaveProperty("userId");
      expect(updateData).not.toHaveProperty("householdId");
    });

    it("menolak membership milik user lain dengan NotFoundException", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptInvitation(membershipId, {
          id: "user-lain",
          email: "lain@example.com",
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(["ACTIVE", "REJECTED", "REMOVED"])(
      "menolak undangan dengan status %s",
      async () => {
        membershipUpdateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.acceptInvitation(membershipId, user),
        ).rejects.toBeInstanceOf(NotFoundException);
      },
    );

    it("menghasilkan NotFoundException jika membership tidak ditemukan", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptInvitation(membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("menjalankan conditional update dan pembacaan response dalam satu transaksi", async () => {
      await service.acceptInvitation(membershipId, user);

      expect(transaction).toHaveBeenCalledOnce();
      expect(membershipUpdateMany).toHaveBeenCalledOnce();
      expect(membershipFindFirst).toHaveBeenCalledWith({
        where: { id: membershipId, userId: user.id, status: "ACTIVE" },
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
    });

    it("mengembalikan NotFoundException jika request lain lebih dulu memproses undangan", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.acceptInvitation(membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipFindFirst).not.toHaveBeenCalled();
    });

    it("meneruskan error jika update gagal", async () => {
      const error = new Error("Pembaruan undangan gagal");
      membershipUpdateMany.mockRejectedValue(error);

      await expect(service.acceptInvitation(membershipId, user)).rejects.toBe(
        error,
      );
    });

    it("mengembalikan field terbatas tanpa data sensitif", async () => {
      const result = await service.acceptInvitation(membershipId, user);

      expect(result).not.toHaveProperty("passwordHash");
      expect(result).not.toHaveProperty("email");
      expect(result).not.toHaveProperty("user");
    });
  });

  describe("rejectInvitation", () => {
    const membershipId = "membership-1";
    const rejectedMembership = {
      id: membershipId,
      householdId: "household-1",
      role: "MEMBER",
      status: "REJECTED",
      joinedAt: null,
      createdAt: new Date("2026-11-19T00:00:00.000Z"),
      updatedAt: new Date("2026-11-19T00:00:00.000Z"),
    };

    beforeEach(() => {
      membershipUpdateMany.mockResolvedValue({ count: 1 });
      membershipFindFirst.mockResolvedValue(rejectedMembership);
    });

    it("menolak undangan PENDING milik user", async () => {
      await expect(service.rejectInvitation(membershipId, user)).resolves.toEqual(
        rejectedMembership,
      );
    });

    it("mengubah status menjadi REJECTED dan mempertahankan joinedAt null", async () => {
      await service.rejectInvitation(membershipId, user);

      expect(membershipUpdateMany).toHaveBeenCalledWith({
        where: { id: membershipId, userId: user.id, status: "PENDING" },
        data: { status: "REJECTED", joinedAt: null },
      });
    });

    it("mempertahankan role tanpa mengubah userId atau householdId", async () => {
      await service.rejectInvitation(membershipId, user);

      const updateData = membershipUpdateMany.mock.calls[0][0].data;
      expect(updateData).toEqual({ status: "REJECTED", joinedAt: null });
      expect(updateData).not.toHaveProperty("role");
      expect(updateData).not.toHaveProperty("userId");
      expect(updateData).not.toHaveProperty("householdId");
    });

    it("menolak membership milik user lain dengan NotFoundException", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.rejectInvitation(membershipId, {
          id: "user-lain",
          email: "lain@example.com",
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(["ACTIVE", "REJECTED", "REMOVED"])(
      "menolak undangan dengan status %s",
      async () => {
        membershipUpdateMany.mockResolvedValue({ count: 0 });

        await expect(
          service.rejectInvitation(membershipId, user),
        ).rejects.toBeInstanceOf(NotFoundException);
      },
    );

    it("menghasilkan NotFoundException jika membership tidak ditemukan", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.rejectInvitation(membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("menjalankan conditional update dan pembacaan response dalam satu transaksi", async () => {
      await service.rejectInvitation(membershipId, user);

      expect(transaction).toHaveBeenCalledOnce();
      expect(membershipUpdateMany).toHaveBeenCalledOnce();
      expect(membershipFindFirst).toHaveBeenCalledWith({
        where: { id: membershipId, userId: user.id, status: "REJECTED" },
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
    });

    it("mengembalikan NotFoundException jika request lain lebih dulu memproses undangan", async () => {
      membershipUpdateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.rejectInvitation(membershipId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(membershipFindFirst).not.toHaveBeenCalled();
    });

    it("meneruskan error jika update gagal", async () => {
      const error = new Error("Pembaruan undangan gagal");
      membershipUpdateMany.mockRejectedValue(error);

      await expect(service.rejectInvitation(membershipId, user)).rejects.toBe(
        error,
      );
    });

    it("mengembalikan field terbatas tanpa data sensitif", async () => {
      const result = await service.rejectInvitation(membershipId, user);

      expect(result).not.toHaveProperty("passwordHash");
      expect(result).not.toHaveProperty("email");
      expect(result).not.toHaveProperty("user");
    });
  });

  describe("findMyInvitations", () => {
    it("berhasil mengambil undangan dari beberapa household", async () => {
      const createdAt = new Date("2026-11-19T00:00:00.000Z");
      const invitations = [
        {
          id: "membership-1",
          status: "PENDING",
          role: "MEMBER",
          createdAt,
          household: {
            id: "household-1",
            name: "Keluarga Rofa",
            description: "Rumah tangga",
          },
        },
        {
          id: "membership-2",
          status: "PENDING",
          role: "MEMBER",
          createdAt: new Date("2026-11-20T00:00:00.000Z"),
          household: {
            id: "household-2",
            name: "Rumah Kedua Rofa",
            description: null,
          },
        },
      ];
      membershipFindMany.mockResolvedValue(invitations);

      await expect(service.findMyInvitations(user)).resolves.toEqual(invitations);
    });

    it("membatasi query pada user login dan status PENDING", async () => {
      await service.findMyInvitations(user);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: user.id, status: "PENDING" },
        }),
      );
    });

    it("tidak mengambil membership milik user lain atau status selain PENDING", async () => {
      await service.findMyInvitations(user);

      const query = membershipFindMany.mock.calls[0][0];
      expect(query.where).toEqual({ userId: user.id, status: "PENDING" });
      expect(query.where.status).not.toBe("ACTIVE");
      expect(query.where.status).not.toBe("REJECTED");
      expect(query.where.status).not.toBe("REMOVED");
    });

    it("menyertakan data household tanpa informasi anggota lain", async () => {
      await service.findMyInvitations(user);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            household: {
              select: { id: true, name: true, description: true },
            },
          }),
        }),
      );
    });

    it("mengembalikan array kosong jika tidak ada undangan", async () => {
      await expect(service.findMyInvitations(user)).resolves.toEqual([]);
    });

    it("menggunakan select terbatas dan urutan createdAt ascending", async () => {
      await service.findMyInvitations(user);

      expect(membershipFindMany).toHaveBeenCalledWith({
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
    });

    it("tidak mengubah membership saat membaca undangan", async () => {
      await service.findMyInvitations(user);

      expect(membershipCreate).not.toHaveBeenCalled();
      expect(membershipUpdate).not.toHaveBeenCalled();
    });

    it("meneruskan error Prisma dengan benar", async () => {
      const error = new Error("Gagal mengambil undangan");
      membershipFindMany.mockRejectedValue(error);

      await expect(service.findMyInvitations(user)).rejects.toBe(error);
    });
  });

  describe("findMyHouseholds", () => {
    it("berhasil mengambil daftar household milik user", async () => {
      const createdAt = new Date("2026-11-19T00:00:00.000Z");
      const updatedAt = new Date("2026-11-20T00:00:00.000Z");
      membershipFindMany.mockResolvedValue([
        {
          role: "OWNER",
          joinedAt: createdAt,
          household: {
            id: "household-1",
            name: "Keluarga Rofa",
            description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
            createdAt,
            updatedAt,
          },
        },
        {
          role: "ADMIN",
          joinedAt: updatedAt,
          household: {
            id: "household-2",
            name: "Rumah Kedua Rofa",
            description: null,
            createdAt,
            updatedAt,
          },
        },
      ]);

      const result = await service.findMyHouseholds(user);

      expect(result).toEqual([
        {
          id: "household-1",
          name: "Keluarga Rofa",
          description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
          createdAt,
          updatedAt,
          role: "OWNER",
          joinedAt: createdAt,
        },
        {
          id: "household-2",
          name: "Rumah Kedua Rofa",
          description: null,
          createdAt,
          updatedAt,
          role: "ADMIN",
          joinedAt: updatedAt,
        },
      ]);
    });

    it("membatasi query pada user yang sedang login dan status ACTIVE", async () => {
      await service.findMyHouseholds(user);

      expect(membershipFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: user.id, status: "ACTIVE" },
        }),
      );
    });

    it("menyertakan household dengan select field yang dibatasi", async () => {
      await service.findMyHouseholds(user);

      expect(membershipFindMany).toHaveBeenCalledWith({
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
    });

    it("menyertakan role dan joinedAt dalam response", async () => {
      const joinedAt = new Date("2026-11-19T00:00:00.000Z");
      membershipFindMany.mockResolvedValue([
        { role: "OWNER", joinedAt, household: { id: "household-1" } },
      ]);

      const result = await service.findMyHouseholds(user);

      expect(result[0]).toMatchObject({ role: "OWNER", joinedAt });
    });

    it("mengembalikan array kosong jika user tidak memiliki household aktif", async () => {
      const result = await service.findMyHouseholds(user);

      expect(result).toEqual([]);
    });

    it("meneruskan error Prisma dengan benar", async () => {
      const error = new Error("Gagal mengambil household");
      membershipFindMany.mockRejectedValue(error);

      await expect(service.findMyHouseholds(user)).rejects.toBe(error);
    });
  });

  describe("findHousehold", () => {
    const householdId = "household-1";
    const joinedAt = new Date("2026-11-19T00:00:00.000Z");

    beforeEach(() => {
      membershipFindFirst.mockResolvedValue({
        role: "OWNER",
        joinedAt,
        household: {
          id: householdId,
          name: "Keluarga Rofa",
          description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
          createdAt: joinedAt,
          updatedAt: joinedAt,
        },
      });
    });

    it("berhasil mengambil detail household dengan membership ACTIVE", async () => {
      const result = await service.findHousehold(householdId, user);

      expect(result).toEqual({
        id: householdId,
        name: "Keluarga Rofa",
        description: "Rumah tangga untuk mengelola kebutuhan keluarga.",
        createdAt: joinedAt,
        updatedAt: joinedAt,
        role: "OWNER",
        joinedAt,
      });
    });

    it("menggunakan householdId dari parameter endpoint", async () => {
      await service.findHousehold(householdId, user);

      expect(membershipFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ householdId }),
        }),
      );
    });

    it("menggunakan userId dari user yang sedang login", async () => {
      await service.findHousehold(householdId, user);

      expect(membershipFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: user.id }),
        }),
      );
    });

    it("hanya mencari membership dengan status ACTIVE", async () => {
      await service.findHousehold(householdId, user);

      expect(membershipFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: "ACTIVE" }),
        }),
      );
    });

    it("menggunakan select terbatas untuk membership dan household", async () => {
      await service.findHousehold(householdId, user);

      expect(membershipFindFirst).toHaveBeenCalledWith({
        where: { householdId, userId: user.id, status: "ACTIVE" },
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
    });

    it("menyertakan role dan joinedAt dalam response", async () => {
      const result = await service.findHousehold(householdId, user);

      expect(result).toMatchObject({ role: "OWNER", joinedAt });
    });

    it("menghasilkan NotFoundException jika membership tidak ditemukan", async () => {
      membershipFindFirst.mockResolvedValue(null);

      await expect(
        service.findHousehold(householdId, user),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(["PENDING", "REJECTED", "REMOVED"])(
      "menolak membership berstatus %s dengan NotFoundException",
      async () => {
        membershipFindFirst.mockResolvedValue(null);

        await expect(
          service.findHousehold(householdId, user),
        ).rejects.toBeInstanceOf(NotFoundException);
      },
    );

    it("meneruskan error Prisma dengan benar", async () => {
      const error = new Error("Gagal mengambil detail household");
      membershipFindFirst.mockRejectedValue(error);

      await expect(service.findHousehold(householdId, user)).rejects.toBe(error);
    });
  });

  describe("update", () => {
    const householdId = "household-1";
    const joinedAt = new Date("2026-11-19T00:00:00.000Z");

    beforeEach(() => {
      membershipFindFirst.mockResolvedValue({ role: "OWNER", joinedAt });
    });

    it("mengizinkan OWNER mengubah nama household", async () => {
      await service.update(householdId, { name: "Rumah Baru Rofa" }, user);

      expect(householdUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: householdId },
          data: { name: "Rumah Baru Rofa" },
        }),
      );
    });

    it("mengizinkan ADMIN mengubah deskripsi household", async () => {
      membershipFindFirst.mockResolvedValue({ role: "ADMIN", joinedAt });

      await service.update(
        householdId,
        { description: "  Rumah tangga Rofa yang baru  " },
        user,
      );

      expect(householdUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { description: "Rumah tangga Rofa yang baru" },
        }),
      );
    });

    it("mengizinkan OWNER mengubah nama dan deskripsi sekaligus", async () => {
      await service.update(
        householdId,
        { name: "  Keluarga Rofa  ", description: "  Rumah Rofa  " },
        user,
      );

      expect(householdUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { name: "Keluarga Rofa", description: "Rumah Rofa" },
        }),
      );
    });

    it("tidak menyertakan field yang tidak dikirim dalam update", async () => {
      await service.update(householdId, { name: "Nama Baru" }, user);

      expect(householdUpdate.mock.calls[0][0].data).toEqual({
        name: "Nama Baru",
      });
    });

    it.each(["OWNER", "ADMIN"])(
      "mengizinkan membership ACTIVE dengan role %s",
      async (role) => {
        membershipFindFirst.mockResolvedValue({ role, joinedAt });

        await expect(
          service.update(householdId, { name: "Nama Baru" }, user),
        ).resolves.toBeDefined();
      },
    );

    it("menolak MEMBER dengan ForbiddenException", async () => {
      membershipFindFirst.mockResolvedValue({ role: "MEMBER", joinedAt });

      await expect(
        service.update(householdId, { name: "Nama Baru" }, user),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(householdUpdate).not.toHaveBeenCalled();
    });

    it("menghasilkan NotFoundException jika membership tidak ditemukan", async () => {
      membershipFindFirst.mockResolvedValue(null);

      await expect(
        service.update(householdId, { name: "Nama Baru" }, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(householdUpdate).not.toHaveBeenCalled();
    });

    it("menggunakan transaction client yang sama untuk pemeriksaan dan update", async () => {
      let client: unknown;
      let checkClient: unknown;
      let updateClient: unknown;
      transaction.mockImplementation(async (callback) => {
        client = {
          householdMember: {
            findFirst: (...args: unknown[]) => {
              checkClient = client;
              return membershipFindFirst(...args);
            },
          },
          household: {
            update: (...args: unknown[]) => {
              updateClient = client;
              return householdUpdate(...args);
            },
          },
        };
        return callback(client);
      });

      await service.update(householdId, { name: "Nama Baru" }, user);

      expect(checkClient).toBe(client);
      expect(updateClient).toBe(client);
      expect(checkClient).toBe(updateClient);
    });

    it("menjalankan pemeriksaan akses dan update dalam satu transaksi", async () => {
      await service.update(householdId, { name: "Nama Baru" }, user);

      expect(transaction).toHaveBeenCalledOnce();
      expect(membershipFindFirst).toHaveBeenCalledOnce();
      expect(householdUpdate).toHaveBeenCalledOnce();
    });

    it("meneruskan error Prisma dengan benar", async () => {
      const error = new Error("Pembaruan household gagal");
      householdUpdate.mockRejectedValue(error);

      await expect(
        service.update(householdId, { name: "Nama Baru" }, user),
      ).rejects.toBe(error);
    });

    it("menyertakan role dan joinedAt dalam response", async () => {
      const result = await service.update(
        householdId,
        { name: "Nama Baru" },
        user,
      );

      expect(result).toMatchObject({ role: "OWNER", joinedAt });
    });
  });

  describe("inviteMember", () => {
    const householdId = "household-1";
    const dto = { email: "  ANGGOTA@example.com  " };
    const membershipPending = {
      householdId,
      role: "MEMBER",
      status: "PENDING",
      joinedAt: null,
    };

    beforeEach(() => {
      membershipFindFirst.mockResolvedValue({ role: "OWNER" });
      membershipFindUnique.mockResolvedValue(null);
      membershipCreate.mockResolvedValue(membershipPending);
      membershipUpdate.mockResolvedValue(membershipPending);
      targetUserFindUnique.mockResolvedValue({ id: "user-2" });
    });

    it.each(["OWNER", "ADMIN"])(
      "%s berhasil mengundang user terdaftar",
      async (role) => {
        membershipFindFirst.mockResolvedValue({ role });

        const result = await service.inviteMember(householdId, dto, user);

        expect(result).toEqual(membershipPending);
        expect(membershipCreate).toHaveBeenCalledOnce();
      },
    );

    it("menolak MEMBER dengan ForbiddenException", async () => {
      membershipFindFirst.mockResolvedValue({ role: "MEMBER" });

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(targetUserFindUnique).not.toHaveBeenCalled();
    });

    it("menolak pengundang tanpa membership ACTIVE dengan NotFoundException", async () => {
      membershipFindFirst.mockResolvedValue(null);

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(targetUserFindUnique).not.toHaveBeenCalled();
    });

    it("menormalisasi email target sebelum pencarian", async () => {
      await service.inviteMember(householdId, dto, user);

      expect(targetUserFindUnique).toHaveBeenCalledWith({
        where: { email: "anggota@example.com" },
        select: { id: true },
      });
    });

    it("menghasilkan NotFoundException jika target tidak ditemukan", async () => {
      targetUserFindUnique.mockResolvedValue(null);

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("melarang pengundang mengundang dirinya sendiri", async () => {
      targetUserFindUnique.mockResolvedValue({ id: user.id });

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(membershipFindUnique).not.toHaveBeenCalled();
    });

    it.each(["ACTIVE", "PENDING"])(
      "menolak target yang sudah berstatus %s",
      async (status) => {
        membershipFindUnique.mockResolvedValue({ id: "membership-2", status });

        await expect(
          service.inviteMember(householdId, dto, user),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(membershipCreate).not.toHaveBeenCalled();
        expect(membershipUpdate).not.toHaveBeenCalled();
      },
    );

    it.each(["REJECTED", "REMOVED"])(
      "mengundang kembali target dengan status %s menggunakan record yang sama",
      async (status) => {
        membershipFindUnique.mockResolvedValue({ id: "membership-2", status });

        const result = await service.inviteMember(householdId, dto, user);

        expect(membershipUpdate).toHaveBeenCalledWith({
          where: { id: "membership-2" },
          data: { role: "MEMBER", status: "PENDING", joinedAt: null },
          select: {
            householdId: true,
            role: true,
            status: true,
            joinedAt: true,
          },
        });
        expect(membershipCreate).not.toHaveBeenCalled();
        expect(result.status).toBe("PENDING");
      },
    );

    it("membuat membership baru sebagai MEMBER PENDING dengan joinedAt null", async () => {
      await service.inviteMember(householdId, dto, user);

      expect(membershipCreate).toHaveBeenCalledWith({
        data: {
          householdId,
          userId: "user-2",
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
    });

    it("menjalankan seluruh query melalui transaction client yang sama", async () => {
      const client = {
        householdMember: {
          findFirst: (...args: unknown[]) => membershipFindFirst(...args),
          findUnique: (...args: unknown[]) => membershipFindUnique(...args),
          create: (...args: unknown[]) => membershipCreate(...args),
          update: (...args: unknown[]) => membershipUpdate(...args),
        },
        user: { findUnique: (...args: unknown[]) => targetUserFindUnique(...args) },
      };
      const transactionCallback = vi.fn((callback) => callback(client));
      transaction.mockImplementation(transactionCallback);

      await service.inviteMember(householdId, dto, user);

      expect(transaction).toHaveBeenCalledOnce();
      const callback = transaction.mock.calls[0][0];
      expect(transactionCallback).toHaveBeenCalledOnce();
      expect(callback).toBeTypeOf("function");
      expect(membershipFindFirst).toHaveBeenCalledOnce();
      expect(targetUserFindUnique).toHaveBeenCalledOnce();
      expect(membershipFindUnique).toHaveBeenCalledOnce();
      expect(membershipCreate).toHaveBeenCalledOnce();
    });

    it("meneruskan error Prisma selain P2002", async () => {
      const error = new Error("Database tidak tersedia");
      membershipCreate.mockRejectedValue(error);

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBe(error);
    });

    it("memetakan error unique constraint P2002 menjadi ConflictException", async () => {
      const error = new Prisma.PrismaClientKnownRequestError(
        "Unique constraint failed",
        { code: "P2002", clientVersion: "7.10.1" },
      );
      membershipCreate.mockRejectedValue(error);

      await expect(
        service.inviteMember(householdId, dto, user),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("tidak mengembalikan data sensitif user", async () => {
      const result = await service.inviteMember(householdId, dto, user);

      expect(result).not.toHaveProperty("passwordHash");
      expect(result).not.toHaveProperty("email");
      expect(result).not.toHaveProperty("token");
    });
  });

  describe("validasi UpdateHouseholdDto", () => {
    const validasi = async (body: object) =>
      validate(plainToInstance(UpdateHouseholdDto, body), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });

    it("menerima nama valid", async () => {
      expect(await validasi({ name: "Keluarga Rofa" })).toHaveLength(0);
    });

    it("melakukan trim pada nama", async () => {
      const dto = plainToInstance(UpdateHouseholdDto, {
        name: "  Keluarga Rofa  ",
      });
      expect(dto.name).toBe("Keluarga Rofa");
      expect(await validate(dto)).toHaveLength(0);
    });

    it.each(["", "   "])("menolak nama kosong atau spasi", async (name) => {
      expect(await validasi({ name })).not.toHaveLength(0);
    });

    it("menolak nama lebih dari 100 karakter", async () => {
      expect(await validasi({ name: "a".repeat(101) })).not.toHaveLength(0);
    });

    it("menolak nama null", async () => {
      expect(await validasi({ name: null })).not.toHaveLength(0);
    });

    it("menerima deskripsi valid", async () => {
      expect(await validasi({ description: "Rumah Rofa" })).toHaveLength(0);
    });

    it("melakukan trim pada deskripsi", async () => {
      const dto = plainToInstance(UpdateHouseholdDto, {
        description: "  Rumah Rofa  ",
      });
      expect(dto.description).toBe("Rumah Rofa");
      expect(await validate(dto)).toHaveLength(0);
    });

    it("menerima deskripsi null", async () => {
      expect(await validasi({ description: null })).toHaveLength(0);
    });

    it("menolak deskripsi lebih dari 500 karakter", async () => {
      expect(await validasi({ description: "a".repeat(501) })).not.toHaveLength(0);
    });

    it("menolak body kosong", async () => {
      expect(await validasi({})).not.toHaveLength(0);
    });

    it("menolak field tidak dikenal", async () => {
      expect(await validasi({ name: "Keluarga Rofa", role: "OWNER" })).not.toHaveLength(0);
    });
  });
});
