import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import type { AuthenticatedUser } from "../auth/decorators/current-user.decorator.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { CreateHouseholdDto } from "./dto/create-household.dto.js";
import { HouseholdsService } from "./households.service.js";
import { UpdateHouseholdDto } from "./dto/update-household.dto.js";
import { InviteHouseholdMemberDto } from "./dto/invite-household-member.dto.js";
import { HouseholdMembersPaginationDto } from "./dto/household-members-pagination.dto.js";

@Controller("households")
@UseGuards(JwtAuthGuard)
export class HouseholdsController {
  constructor(private readonly householdsService: HouseholdsService) {}

  @Get()
  findMyHouseholds(@CurrentUser() user: AuthenticatedUser) {
    return this.householdsService.findMyHouseholds(user);
  }

  @Get("invitations")
  findMyInvitations(@CurrentUser() user: AuthenticatedUser) {
    return this.householdsService.findMyInvitations(user);
  }

  @Patch("invitations/:membershipId/accept")
  acceptInvitation(
    @Param("membershipId", new ParseUUIDPipe()) membershipId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.acceptInvitation(membershipId, user);
  }

  @Patch("invitations/:membershipId/reject")
  rejectInvitation(
    @Param("membershipId", new ParseUUIDPipe()) membershipId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.rejectInvitation(membershipId, user);
  }

  @Delete(":householdId/members/:membershipId")
  removeMember(
    @Param("householdId", new ParseUUIDPipe()) householdId: string,
    @Param("membershipId", new ParseUUIDPipe()) membershipId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.removeMember(householdId, membershipId, user);
  }

  @Get(":householdId")
  findHousehold(
    @Param("householdId", new ParseUUIDPipe()) householdId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.findHousehold(householdId, user);
  }

  @Get(":householdId/members")
  findHouseholdMembers(
    @Param("householdId", new ParseUUIDPipe()) householdId: string,
    @Query() pagination: HouseholdMembersPaginationDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.findHouseholdMembers(
      householdId,
      user,
      pagination,
    );
  }

  @Patch(":householdId")
  update(
    @Param("householdId", new ParseUUIDPipe()) householdId: string,
    @Body() dto: UpdateHouseholdDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.update(householdId, dto, user);
  }

  @Post(":householdId/members")
  inviteMember(
    @Param("householdId", new ParseUUIDPipe()) householdId: string,
    @Body() dto: InviteHouseholdMemberDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.inviteMember(householdId, dto, user);
  }

  @Post()
  create(
    @Body() dto: CreateHouseholdDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.householdsService.create(dto, user);
  }
}
