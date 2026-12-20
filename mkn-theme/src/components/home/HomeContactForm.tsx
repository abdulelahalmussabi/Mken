"use client";

import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AlertCircle, Loader2, Send } from "lucide-react";
import { useApp } from "@/context/AppContext";
import { useLanguage } from "@/context/LanguageContext";

type ContactFormValues = {
  name: string;
  email: string;
  message: string;
};

export function HomeContactForm() {
  const { t: _t } = useLanguage();
  const { addContactMessage } = useApp();
  const [submitting, setSubmitting] = useState(false);
  const contactSchema = useMemo(
    () =>
      z.object({
        name: z.string().min(3, { message: _t("public.contact.validation.nameMin") }),
        email: z.string().email({ message: _t("public.contact.validation.emailInvalid") }),
        message: z.string().min(10, { message: _t("public.contact.validation.messageMin") }),
      }),
    [_t]
  );
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ContactFormValues>({ resolver: zodResolver(contactSchema) });

  const onSubmit = async (data: ContactFormValues) => {
    setSubmitting(true);
    try {
      await addContactMessage(data.name, data.email, data.message);
      reset();
    } catch {
      // Toast is raised by the app context.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 space-y-5 shadow-xl"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="space-y-2">
          <label htmlFor="home-contact-name" className="block text-xs font-bold text-slate-800">
            {_t("ui.s0485")}
          </label>
          <input
            id="home-contact-name"
            {...register("name")}
            type="text"
            placeholder={_t("ui.s0480")}
            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 text-sm"
          />
          {errors.name ? <p className="text-xs text-rose-700">{errors.name.message}</p> : null}
        </div>
        <div className="space-y-2">
          <label htmlFor="home-contact-email" className="block text-xs font-bold text-slate-800">
            {_t("ui.s0507")}
          </label>
          <input
            id="home-contact-email"
            {...register("email")}
            type="email"
            placeholder="name@company.sa"
            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 text-sm"
          />
          {errors.email ? <p className="text-xs text-rose-700">{errors.email.message}</p> : null}
        </div>
      </div>
      <div className="space-y-2">
        <label htmlFor="home-contact-message" className="block text-xs font-bold text-slate-800">
          {_t("ui.s0991")}
        </label>
        <textarea
          id="home-contact-message"
          {...register("message")}
          rows={4}
          className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 text-sm"
        />
        {errors.message ? (
          <p className="text-xs text-rose-700 flex items-center gap-1">
            <AlertCircle className="w-3.5 h-3.5" aria-hidden />
            {errors.message.message}
          </p>
        ) : null}
      </div>
      <button
        type="submit"
        disabled={submitting}
        className="w-full py-4 font-bold text-white rounded-xl bg-emerald-700 hover:bg-emerald-800 flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {submitting ? <Loader2 className="w-5 h-5 animate-spin" aria-hidden /> : <Send className="w-5 h-5" aria-hidden />}
        {_t("ui.s0218")}
      </button>
    </form>
  );
}
