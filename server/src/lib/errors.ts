export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export const notFound = () => new HttpError(404, 'not_found', 'পাওয়া যায়নি।');
export const unauthorized = () => new HttpError(401, 'unauthorized', 'এই কাজটি শুধু অ্যাডমিন করতে পারেন। অ্যাডমিন হিসেবে লগইন করুন।');
export const forbidden = () => new HttpError(403, 'forbidden', 'এই কাজটি করার অনুমতি নেই।');
