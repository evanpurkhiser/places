CREATE TABLE "transit_tiles" (
	"x" smallint NOT NULL,
	"y" smallint NOT NULL,
	"data" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transit_tiles_x_y_pk" PRIMARY KEY("x","y")
);
