import { Transform } from "class-transformer";
import {
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
  ValidationArguments,
  Allow,
} from "class-validator";

@ValidatorConstraint({ name: "householdUpdateFields", async: false })
class HouseholdUpdateFieldsConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, arguments_: ValidationArguments) {
    const dto = arguments_.object as UpdateHouseholdDto;
    const hasName = dto.name !== undefined;
    const hasDescription = dto.description !== undefined;

    if (!hasName && !hasDescription) return false;
    if (
      hasName &&
      (typeof dto.name !== "string" ||
        dto.name.length < 1 ||
        dto.name.length > 100)
    ) {
      return false;
    }
    if (
      hasDescription &&
      dto.description !== null &&
      (typeof dto.description !== "string" || dto.description.length > 500)
    ) {
      return false;
    }

    return true;
  }

  defaultMessage() {
    return "Field update household tidak valid";
  }
}

export class UpdateHouseholdDto {
  @Transform(({ value }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @Validate(HouseholdUpdateFieldsConstraint)
  name?: string;

  @Transform(({ value }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @Allow()
  description?: string | null;
}
