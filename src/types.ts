// ─── OMDb API Types ───────────────────────────────────────
//
// A OMDb responde HTTP 200 (ou 401) com `Response: "False"` e um `Error`
// quando algo dá errado ("Movie not found!", "Request limit reached!"...).
// Por isso toda resposta é uma união discriminada por `Response`:
// depois de checar `data.Response === "True"`, o TypeScript sabe
// exatamente quais campos existem.

export type OMDbError = {
  Response: "False";
  Error:    string;
};

export type OMDbMovie = {
  imdbID: string;
  Title:  string;
};

export type OMDbSearchOk = {
  Response:     "True";
  Search:       OMDbMovie[];
  totalResults: string;
};

export type OMDbSearchResponse = OMDbSearchOk | OMDbError;

export type OMDbDetail = {
  Response:   "True";
  Title:      string;
  Year:       string;
  Rated:      string;
  Runtime:    string;
  Genre:      string;
  Director:   string;
  Actors:     string;
  Plot:       string;
  Country:    string;
  Awards:     string;
  BoxOffice?: string;
  imdbRating: string;
  imdbID:     string;
  Poster?:    string;
  Ratings?:   Array<{ Source: string; Value: string }>;
};

export type OMDbDetailResponse = OMDbDetail | OMDbError;
