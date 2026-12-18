import { z } from "zod";

/** Same wording as WEAK_PASSWORD_MESSAGE in email-auth.ts. */
export const SIGNUP_PASSWORD_MESSAGE =
  "كلمة المرور ضعيفة. استخدم 8 خانات على الأقل وتجنب كلمات المرور الشائعة.";

export const signupPasswordField = z.string().min(8, { message: SIGNUP_PASSWORD_MESSAGE });

export const registerSchema = z.object({
  full_name: z.string().min(3, { message: "الاسم الكامل يجب أن يتكون من 3 حروف على الأقل" }),
  business_name: z.string().min(2, { message: "اسم النشاط التجاري يجب أن يتكون من حرفين على الأقل" }),
  activity_id: z.string().min(2, { message: "يرجى اختيار نوع النشاط التجاري" }),
  email: z.string().email({ message: "يرجى إدخال بريد إلكتروني صحيح" }),
  password: signupPasswordField,
  phone: z.string().min(9, { message: "يرجى إدخال رقم جوال صحيح (مثال: 0551234567)" }),
});

/** `/auth` register tab: activity is optional so OAuth and email can continue without one. */
export const authRegisterSchema = registerSchema.extend({
  activity_id: z.string().optional(),
});

export type RegisterFormValues = z.infer<typeof registerSchema>;
export type AuthRegisterFormValues = z.infer<typeof authRegisterSchema>;
