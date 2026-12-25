import { readFile } from "node:fs/promises";
import { z } from "zod";
import { isHanoiName } from "./hanoi-location.js";
import type { PersonalSearchProfile } from "./models.js";

export const DEFAULT_PERSONAL_SEARCH_PROFILE: PersonalSearchProfile = {
  id: "personal-vietnam-engineering",
  roles: ["Backend Developer", "Software Engineer", "Full-stack Developer"],
  seniorities: ["intern", "fresher", "junior"],
  preferredTechnologies: [
    "Python",
    "FastAPI",
    "Go",
    "Golang",
    "Node.js",
    "TypeScript",
  ],
  technologyGroups: [
    { label: "Python", technologies: ["Python"] },
    { label: "Go/Golang", technologies: ["Go", "Golang"] },
    {
      label: "Node.js/TypeScript",
      technologies: ["Node.js", "TypeScript"],
    },
    { label: "FastAPI", technologies: ["FastAPI"] },
  ],
  lowerPriorityTechnologies: ["Java", "PHP", "C#"],
  employerDiscoverySectors: [
    "software",
    "saas",
    "fintech",
    "cybersecurity",
    "technology",
  ],
  discoveryStrategyAllocation: {
    jobDiscoveryShare: 1,
    employerDiscoveryShare: 0,
  },
  locationConstraint: "hanoiOnly",
  domainDenylist: [
    "baomoi.com",
    "vietnam.vn",
    "vnexpress.net",
  ],
  preferredLocation: { city: "Hanoi", country: "Vietnam" },
  querySelection: {
    priorityBuckets: [
      {
        kind: "technology",
        role: "Backend Developer",
        technologyGroup: "Python",
      },
      {
        kind: "technology",
        role: "Backend Developer",
        technologyGroup: "Go/Golang",
      },
      {
        kind: "technology",
        role: "Backend Developer",
        technologyGroup: "Node.js/TypeScript",
      },
      {
        kind: "technology",
        role: "Software Engineer",
        technologyGroup: "Python",
      },
      {
        kind: "technology",
        role: "Full-stack Developer",
        technologyGroup: "Go/Golang",
      },
      {
        kind: "technology",
        role: "Software Engineer",
        technologyGroup: "Node.js/TypeScript",
      },
    ],
    languageOrder: ["en", "vi"],
    freshnessWindow: "pm",
    unrestrictedQueryShare: 0.25,
  },
  queryBudget: 12,
};

const profileSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    roles: z.array(z.string().trim().min(1).max(80)).min(1).max(12),
    seniorities: z
      .array(z.enum(["intern", "fresher", "junior"]))
      .min(1)
      .max(3),
    preferredTechnologies: z
      .array(z.string().trim().min(1).max(60))
      .max(30),
    technologyGroups: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            technologies: z
              .array(z.string().trim().min(1).max(60))
              .min(1)
              .max(10),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    lowerPriorityTechnologies: z
      .array(z.string().trim().min(1).max(60))
      .max(30),
    domainDenylist: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .max(253)
          .regex(
            /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
            "Use a hostname without a scheme, path, wildcard, or port.",
          ),
      )
      .max(25),
    employerDiscoverySectors: z
      .array(
        z.enum(["software", "saas", "fintech", "cybersecurity", "technology"]),
      )
      .min(1)
      .max(5),
    discoveryStrategyAllocation: z
      .object({
        jobDiscoveryShare: z.number().min(0).max(1),
        employerDiscoveryShare: z.number().min(0).max(1),
      })
      .strict(),
    locationConstraint: z.literal("hanoiOnly"),
    preferredLocation: z
      .object({
        city: z.string().trim().min(1).max(80),
        country: z.literal("Vietnam"),
      })
      .strict(),
    querySelection: z
      .object({
        priorityBuckets: z
          .discriminatedUnion("kind", [
            z
              .object({
                kind: z.literal("general"),
                role: z.string().trim().min(1).max(80),
              })
              .strict(),
            z
              .object({
                kind: z.literal("technology"),
                role: z.string().trim().min(1).max(80),
                technologyGroup: z.string().trim().min(1).max(80),
              })
              .strict(),
          ])
          .array()
          .min(1)
          .max(30),
        senioritySchedule: z
          .array(z.enum(["intern", "fresher", "junior"]))
          .min(3)
          .max(12)
          .optional(),
        languageOrder: z
          .array(z.enum(["en", "vi"]))
          .length(2),
        freshnessWindow: z
          .union([
            z.enum(["pd", "pw", "pm", "py"]),
            z.string().regex(/^\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2}$/),
          ])
          .nullable(),
        unrestrictedQueryShare: z.number().min(0).max(1),
      })
      .strict(),
    queryBudget: z.number().int().min(1).max(100),
  })
  .strict()
  .superRefine((profile, context) => {
    if (!isHanoiName(profile.preferredLocation.city)) {
      context.addIssue({
        code: "custom",
        path: ["preferredLocation", "city"],
        message: "Strict Hanoi-only profiles must target Hanoi.",
      });
    }
    if (
      new Set(profile.employerDiscoverySectors).size !==
      profile.employerDiscoverySectors.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["employerDiscoverySectors"],
        message: "Employer discovery sectors must be unique.",
      });
    }
    if (
      Math.abs(
        profile.discoveryStrategyAllocation.jobDiscoveryShare +
          profile.discoveryStrategyAllocation.employerDiscoveryShare -
          1,
      ) > 1e-9
    ) {
      context.addIssue({
        code: "custom",
        path: ["discoveryStrategyAllocation"],
        message: "Job and employer discovery shares must sum to 1.",
      });
    }
    const roleKeys = profile.roles.map((role) => role.toLowerCase());
    if (new Set(roleKeys).size !== roleKeys.length) {
      context.addIssue({
        code: "custom",
        path: ["roles"],
        message: "Roles must not contain duplicates.",
      });
    }
    const preferred = new Set(
      profile.preferredTechnologies.map((technology) =>
        technology.toLowerCase(),
      ),
    );
    if (
      new Set(profile.domainDenylist).size !== profile.domainDenylist.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["domainDenylist"],
        message: "Domain denylist entries must be unique.",
      });
    }
    if (
      profile.lowerPriorityTechnologies.some((technology) =>
        preferred.has(technology.toLowerCase()),
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["lowerPriorityTechnologies"],
        message: "Preferred and lower-priority technologies must not overlap.",
      });
    }

    const technologyGroupMembers = profile.technologyGroups.flatMap(
      (group) => group.technologies,
    );
    const technologyGroupLabels = profile.technologyGroups.map((group) =>
      group.label.toLowerCase(),
    );
    if (
      new Set(technologyGroupLabels).size !== technologyGroupLabels.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["technologyGroups"],
        message: "Technology group labels must be unique.",
      });
    }
    const normalizedMembers = technologyGroupMembers.map((technology) =>
      technology.toLowerCase(),
    );
    if (new Set(normalizedMembers).size !== normalizedMembers.length) {
      context.addIssue({
        code: "custom",
        path: ["technologyGroups"],
        message: "A preferred technology may appear in only one group.",
      });
    }
    if (
      preferred.size !== normalizedMembers.length ||
      [...preferred].some((technology) => !normalizedMembers.includes(technology))
    ) {
      context.addIssue({
        code: "custom",
        path: ["technologyGroups"],
        message: "Technology groups must cover every preferred technology exactly once.",
      });
    }

    const languages = profile.querySelection.languageOrder;
    if (new Set(languages).size !== languages.length) {
      context.addIssue({
        code: "custom",
        path: ["querySelection", "languageOrder"],
        message: "Language order must include English and Vietnamese exactly once.",
      });
    }
    const schedule = profile.querySelection.senioritySchedule;
    if (
      schedule !== undefined &&
      (profile.seniorities.some((seniority) => !schedule.includes(seniority)) ||
        schedule.some((seniority) => !profile.seniorities.includes(seniority)))
    ) {
      context.addIssue({
        code: "custom",
        path: ["querySelection", "senioritySchedule"],
        message: "Seniority schedule must contain only selected seniorities and include each selected seniority.",
      });
    }
    for (const [index, bucket] of profile.querySelection.priorityBuckets.entries()) {
      if (
        !profile.roles.some(
          (role) => role.toLowerCase() === bucket.role.toLowerCase(),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["querySelection", "priorityBuckets", index, "role"],
          message: "Priority bucket role must be one of the selected roles.",
        });
      }
      if (
        bucket.kind === "technology" &&
        !profile.technologyGroups.some(
          (group) => group.label.toLowerCase() === bucket.technologyGroup.toLowerCase(),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: [
            "querySelection",
            "priorityBuckets",
            index,
            "technologyGroup",
          ],
          message: "Priority bucket technology group must be configured.",
        });
      }
    }
  });

export function validateSearchProfile(value: unknown): PersonalSearchProfile {
  const parsed = profileSchema.parse(value);
  const {
    senioritySchedule: _legacySenioritySchedule,
    ...querySelection
  } = parsed.querySelection;
  return { ...parsed, querySelection };
}

export async function loadSearchProfile(
  path: string,
): Promise<PersonalSearchProfile> {
  const contents = await readFile(path, "utf8");
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    const reason =
      error instanceof Error ? error.message : "Invalid JSON syntax.";
    throw new Error(`Search profile is not valid JSON: ${reason}`);
  }
  try {
    return validateSearchProfile(value);
  } catch (error) {
    if (error instanceof z.ZodError) {
      throw new Error(`Search profile is invalid: ${error.message}`);
    }
    throw error;
  }
}
